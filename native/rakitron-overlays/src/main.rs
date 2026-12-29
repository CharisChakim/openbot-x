#![windows_subsystem = "windows"]

use std::io::{self, BufRead, Read, Write};
use std::mem::size_of;
use std::ptr::{null, null_mut};
use std::thread;
use windows_sys::w;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const CLASS: *const u16 = w!("RakitronOverlay");
const NEAR: i32 = 20;
const MAX_PIXELS: usize = 4 * 1024 * 1024;

fn read_frame() -> Option<(POINT, SIZE, Vec<u8>)> {
    let mut input = io::stdin().lock();
    let mut line = String::new();
    input.by_ref().take(128).read_line(&mut line).ok()?;
    if !line.ends_with('\n') {
        return None;
    }
    let mut fields = line.split_ascii_whitespace();
    if fields.next()? != "show" || fields.next()? != "1" {
        return None;
    }
    let position = POINT {
        x: fields.next()?.parse().ok()?,
        y: fields.next()?.parse().ok()?,
    };
    let size = SIZE {
        cx: fields.next()?.parse().ok()?,
        cy: fields.next()?.parse().ok()?,
    };
    if fields.next().is_some() || !(1..=8192).contains(&size.cx) || !(1..=8192).contains(&size.cy) {
        return None;
    }
    let count = size.cx as usize * size.cy as usize;
    if count > MAX_PIXELS {
        return None;
    }
    let mut pixels = vec![0; count * 4];
    input.read_exact(&mut pixels).ok()?;
    Some((position, size, pixels))
}

struct Surface {
    window: HWND,
    origin: POINT,
    size: SIZE,
    mask: Vec<u64>,
    hovered: bool,
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe { DestroyWindow(self.window) };
    }
}

impl Surface {
    fn new(origin: POINT, size: SIZE) -> Option<Self> {
        let window = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST,
                CLASS,
                CLASS,
                WS_POPUP,
                0,
                0,
                0,
                0,
                null_mut(),
                null_mut(),
                GetModuleHandleW(null()),
                null(),
            )
        };
        if window.is_null() {
            return None;
        }
        Some(Self {
            window,
            origin,
            size,
            mask: Vec::new(),
            hovered: false,
        })
    }

    fn show(&mut self, pixels: &[u8]) -> bool {
        let size = self.size;
        let origin = self.origin;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size.cx,
                biHeight: -size.cy,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return false;
            }
            let mut data = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut data, null_mut(), 0);
            if bitmap.is_null() {
                DeleteDC(dc);
                return false;
            }
            let before = SelectObject(dc, bitmap);
            let updated = if before.is_null() || data.is_null() {
                false
            } else {
                std::ptr::copy_nonoverlapping(pixels.as_ptr(), data.cast(), pixels.len());
                UpdateLayeredWindow(
                    self.window,
                    null_mut(),
                    &origin,
                    &size,
                    dc,
                    &POINT::default(),
                    0,
                    &blend,
                    ULW_ALPHA,
                ) != 0
            };
            if !before.is_null() {
                SelectObject(dc, before);
            }
            DeleteObject(bitmap);
            DeleteDC(dc);
            if !updated {
                return false;
            }
        }
        self.mask = vec![0; (pixels.len() / 4).div_ceil(64)];
        for (index, pixel) in pixels.as_chunks::<4>().0.iter().enumerate() {
            if pixel[3] != 0 {
                self.mask[index / 64] |= 1 << (index % 64);
            }
        }
        unsafe {
            SetWindowPos(
                self.window,
                HWND_TOPMOST,
                origin.x,
                origin.y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            ) != 0
        }
    }

    fn near(&self, x: i32, y: i32) -> bool {
        if x < -NEAR || y < -NEAR || x >= self.size.cx + NEAR || y >= self.size.cy + NEAR {
            return false;
        }
        for row in (y - NEAR).max(0)..=(y + NEAR).min(self.size.cy - 1) {
            for col in (x - NEAR).max(0)..=(x + NEAR).min(self.size.cx - 1) {
                let index = (row * self.size.cx + col) as usize;
                if self.mask[index / 64] & (1 << (index % 64)) != 0
                    && (row - y).pow(2) + (col - x).pow(2) <= NEAR * NEAR
                {
                    return true;
                }
            }
        }
        false
    }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_CLOSE => 0,
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}

fn track_pointer(surface: &mut Surface, output: &mut impl Write) -> io::Result<()> {
    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) } == 0 {
        return Ok(());
    }
    let x = point.x.saturating_sub(surface.origin.x);
    let y = point.y.saturating_sub(surface.origin.y);
    let near = surface.near(x, y);
    if surface.hovered != near {
        surface.hovered = near;
        let event = if near { "hover" } else { "leave" };
        writeln!(output, "{event} 1 {x} {y}")?;
    }
    Ok(())
}

fn main() -> io::Result<()> {
    let mut msg = MSG::default();
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: GetModuleHandleW(null()),
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            lpszClassName: CLASS,
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    let mut output = io::stdout().lock();
    writeln!(output, "ready")?;
    output.flush()?;
    let Some((origin, size, pixels)) = read_frame() else {
        writeln!(output, "error 1")?;
        return Err(io::ErrorKind::InvalidData.into());
    };
    let Some(mut surface) = Surface::new(origin, size) else {
        writeln!(output, "error 1")?;
        return Err(io::Error::last_os_error());
    };
    let timer = unsafe { SetTimer(null_mut(), 0, 32, None) };
    if timer == 0 || !surface.show(&pixels) {
        writeln!(output, "error 1")?;
        return Err(io::Error::last_os_error());
    }
    drop(pixels);
    let thread_id = unsafe { GetCurrentThreadId() };
    thread::spawn(move || {
        let _ = io::stdin().read(&mut [0]);
        if unsafe { PostThreadMessageW(thread_id, WM_QUIT, 0, 0) } == 0 {
            std::process::exit(1);
        }
    });
    writeln!(output, "shown 1")?;
    track_pointer(&mut surface, &mut output)?;
    output.flush()?;
    loop {
        match unsafe { GetMessageW(&mut msg, null_mut(), 0, 0) } {
            -1 => return Err(io::Error::last_os_error()),
            0 => break,
            _ => {}
        }
        match msg.message {
            WM_TIMER if msg.hwnd.is_null() && msg.wParam == timer => {
                track_pointer(&mut surface, &mut output)?;
            }
            WM_MOUSEMOVE => track_pointer(&mut surface, &mut output)?,
            WM_LBUTTONDOWN | WM_RBUTTONDOWN if msg.hwnd == surface.window => {
                let x = msg.lParam as i16;
                let y = (msg.lParam >> 16) as i16;
                let event = if msg.message == WM_LBUTTONDOWN {
                    "click"
                } else {
                    "right"
                };
                writeln!(output, "{event} 1 {x} {y}")?;
            }
            _ => unsafe {
                DispatchMessageW(&msg);
            },
        }
        output.flush()?;
    }
    unsafe { KillTimer(null_mut(), timer) };
    Ok(())
}
