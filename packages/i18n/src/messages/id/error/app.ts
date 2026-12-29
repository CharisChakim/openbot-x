import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/app";

export const messages = {
  "error.app.externalLinkProtocol": "Hanya tautan HTTP(S) yang dapat dibuka di browser eksternal.",
  "error.app.notificationsUnsupported": "Sistem ini tidak mendukung notifikasi desktop.",
  "error.app.notificationSettingsMissing": "Sistem ini tidak memiliki halaman pengaturan notifikasi.",
  "error.app.notReady": "OpenBot belum siap.",
  "error.app.macSecureStorageUnavailable": "Penyimpanan aman macOS tidak tersedia.",
  "error.app.secretStorageUnavailable": "Penyimpanan rahasia sistem tidak tersedia.",
  "error.app.remoteIdentityUnavailable": "Identitas host jarak jauh tidak tersedia.",
  "error.app.iceServersMissing": "Signal jarak jauh belum memberikan server ICE.",
  "error.app.finishLocalTest": "Selesaikan uji lokal sebelum beralih layar.",
  "error.app.windowBlockedBySecuritySoftware":
    "Perangkat lunak keamanan di komputer ini mungkin memblokir jendela OpenBot. Di perangkat lunak keamanan Anda, misalnya Kaspersky, tambahkan OpenBot.exe sebagai aplikasi tepercaya. Lalu mulai ulang OpenBot.",
  "error.app.fileWindowUnavailable":
    "OpenBot tidak dapat membuka jendela file karena desktop Linux ini tidak dapat memuat gambarnya. Instal atau perbaiki bubblewrap, dan instal portal desktop dengan pemilih file, misalnya xdg-desktop-portal-gtk. Lalu mulai ulang OpenBot.",
  "error.nouride.auth": "Nouride menolak token kontrol. Periksa token, lalu hubungkan lagi.",
  "error.nouride.network": "Server Nouride tidak dapat dijangkau. Periksa URL dan koneksinya.",
  "error.nouride.invalid": "Permintaan Nouride tidak valid. Periksa masukan dan coba lagi.",
  "error.nouride.invalidUrl":
    "Masukkan origin server Nouride atau alamat /dashboard yang tepat. Gunakan HTTPS, atau HTTP hanya pada komputer ini. Jangan sertakan kredensial, kueri, fragmen, atau jalur lain.",
  "error.nouride.invalidToken":
    "Masukkan token kontrol lama Nouride yang valid di kolom token. Jangan sertakan token di URL atau nama server.",
  "error.nouride.unsupported": "Server ini tidak mendukung kontrol Nouride yang diperlukan Rakitron.",
  "error.nouride.storage": "Koneksi Nouride tidak dapat disimpan di penyimpanan aman komputer ini.",
  "error.nouride.attachment": "Lampirkan hingga 4 file, masing-masing maksimal 8 MiB.",
  "error.nouride.denied": "Tindakan Nouride ini tidak diizinkan.",
  "error.nouride.failed": "Tindakan Nouride tidak dapat diselesaikan. Coba lagi.",
} as const satisfies PartialTranslation<typeof source>;
