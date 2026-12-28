param([Parameter(Mandatory)][int]$DesktopPid,[Parameter(Mandatory)][string]$ProfilePath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;using System.Text;using System.Runtime.InteropServices;
public static class RakitronTaskbarCheck {
 public delegate bool CB(IntPtr h,IntPtr p);
 [DllImport("user32.dll")]public static extern bool EnumWindows(CB cb,IntPtr p);
 [DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",EntryPoint="GetWindowLongW")]public static extern int GetWindowLong(IntPtr h,int i);
 [DllImport("user32.dll",EntryPoint="GetClassLongPtrW")]public static extern IntPtr GetClassLongPtr(IntPtr h,int i);
 [DllImport("user32.dll")]public static extern IntPtr SendMessageTimeout(IntPtr h,uint m,UIntPtr w,IntPtr l,uint f,uint t,out UIntPtr r);
 [StructLayout(LayoutKind.Sequential)]public struct Key{public Guid format;public uint pid;}
 [StructLayout(LayoutKind.Explicit,Size=24)]public struct Variant{[FieldOffset(0)]public ushort vt;[FieldOffset(8)]public IntPtr ptr;}
 [ComImport,Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 public interface Store{[PreserveSig]int GetCount(out uint count);[PreserveSig]int GetAt(uint i,out Key k);[PreserveSig]int GetValue(ref Key k,out Variant v);[PreserveSig]int SetValue(ref Key k,ref Variant v);[PreserveSig]int Commit();}
 [DllImport("shell32.dll")]public static extern int SHGetPropertyStoreForWindow(IntPtr h,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out Store store);
 [DllImport("ole32.dll")]public static extern int PropVariantClear(ref Variant v);
 public static string ReadAppProperty(IntPtr h,uint id){var iid=new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");Store s;Marshal.ThrowExceptionForHR(SHGetPropertyStoreForWindow(h,ref iid,out s));try{var k=new Key{format=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),pid=id};Variant v;Marshal.ThrowExceptionForHR(s.GetValue(ref k,out v));try{return v.vt==31?Marshal.PtrToStringUni(v.ptr):v.vt==8?Marshal.PtrToStringBSTR(v.ptr):null;}finally{PropVariantClear(ref v);}}finally{Marshal.ReleaseComObject(s);}}
}
'@
$script:main=[IntPtr]::Zero
[void][RakitronTaskbarCheck]::EnumWindows({param($h,$p)[uint32]$owner=0;[void][RakitronTaskbarCheck]::GetWindowThreadProcessId($h,[ref]$owner);if($owner -eq $DesktopPid -and [RakitronTaskbarCheck]::IsWindowVisible($h)){$t=[Text.StringBuilder]::new(128);[void][RakitronTaskbarCheck]::GetWindowText($h,$t,128);if($t.ToString() -ceq 'Rakitron' -and (([RakitronTaskbarCheck]::GetWindowLong($h,-16) -band 0xC00000) -eq 0xC00000)){$script:main=$h;return $false}};return $true},[IntPtr]::Zero)
if($script:main -eq [IntPtr]::Zero){throw 'Rakitron main HWND missing'}
$identity=[RakitronTaskbarCheck]::ReadAppProperty($script:main,5)
$resource=[RakitronTaskbarCheck]::ReadAppProperty($script:main,3)
$relaunchName=[RakitronTaskbarCheck]::ReadAppProperty($script:main,4)
if($identity -cne 'app.openbot.desktop.x' -or $relaunchName -notmatch 'Rakitron'){throw "App identity mismatch: $identity / $relaunchName"}
if(!$resource){throw 'Taskbar relaunch icon resource missing'}
$icoPath=($resource -replace ',\s*0$','').Trim('"')
$icoFolder=Join-Path $ProfilePath 'taskbar-icons'
if((Split-Path -Parent $icoPath) -ne $icoFolder -or !(Test-Path -LiteralPath $icoPath -PathType Leaf)){throw 'Icon resource outside disposable profile'}
$bytes=[IO.File]::ReadAllBytes($icoPath)
$digest=[Security.Cryptography.SHA256]::Create();try{$sha=[BitConverter]::ToString($digest.ComputeHash($bytes)).Replace('-','').ToLowerInvariant()}finally{$digest.Dispose()}
if([IO.Path]::GetFileNameWithoutExtension($icoPath) -cne $sha.Substring(0,16)){throw 'Incorrect icon cache key'}
if([BitConverter]::ToUInt16($bytes,2) -ne 1 -or [BitConverter]::ToUInt16($bytes,4) -ne 7){throw 'Incorrect ICO directory'}
function Measure-Icon($b){$s=$b.Width;$opaque=0;$corners=0;$blue=0;$white=0;for($y=0;$y -lt $b.Height;$y++){for($x=0;$x -lt $s;$x++){$c=$b.GetPixel($x,$y);if($c.A -gt 200){$opaque++;if(($x -lt $s/4 -and $y -lt $s/4) -or ($x -ge $s*3/4 -and $y -lt $s/4) -or ($x -lt $s/4 -and $y -ge $s*3/4) -or ($x -ge $s*3/4 -and $y -ge $s*3/4)){$corners++};if($c.R -lt 60 -and $c.G -gt 85 -and $c.B -gt 145){$blue++};if($c.R -gt 235 -and $c.G -gt 235 -and $c.B -gt 235){$white++}}}};if($corners -gt 1 -or !$blue -or !$white){throw "Non-kite icon at $s px: corners=$corners, blue=$blue, white=$white"};return [ordered]@{size=$s;opaque=$opaque;corners=$corners;blue=$blue;white=$white}}
$sizes=@(16,24,32,48,64,128,256);$frames=@()
for($i=0;$i -lt $sizes.Count;$i++){$s=$sizes[$i];$at=6+16*$i;$entrySize=if($bytes[$at] -eq 0){256}else{[int]$bytes[$at]};if($entrySize -ne $s){throw 'ICO size mismatch'};$offset=[BitConverter]::ToUInt32($bytes,$at+12);$length=[BitConverter]::ToUInt32($bytes,$at+8);$stream=[IO.MemoryStream]::new($bytes,[int]$offset,[int]$length);try{$b=[Drawing.Bitmap]::new($stream);try{if($b.Width -ne $s -or $b.Height -ne $s){throw 'ICO PNG frame dimension mismatch'};$frames+=Measure-Icon $b}finally{$b.Dispose()}}finally{$stream.Dispose()}}
$windowIcons=@()
foreach($n in 0,1){[UIntPtr]$handle=[UIntPtr]::Zero;[void][RakitronTaskbarCheck]::SendMessageTimeout($script:main,0x7F,[UIntPtr]::new([uint32]$n),[IntPtr]::Zero,2,1000,[ref]$handle);$h=[IntPtr]::new([Int64]$handle.ToUInt64());if($h -eq [IntPtr]::Zero){$h=[RakitronTaskbarCheck]::GetClassLongPtr($script:main,$(if($n -eq 0){-34}else{-14}))};if($h -eq [IntPtr]::Zero){throw "Native window icon $n missing"};$icon=[Drawing.Icon]::FromHandle($h);$b=$icon.ToBitmap();try{$windowIcons+=Measure-Icon $b}finally{$b.Dispose();$icon.Dispose()}}
[ordered]@{passed=$true;name=$relaunchName;appId=$identity;iconHash=$sha;frames=$frames;windowIcons=$windowIcons}|ConvertTo-Json -Compress -Depth 6