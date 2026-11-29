const CONFIG = {
  // 1. (OPSIONAL) Isi URL Web App Google Apps Script setelah deploy Code.gs
  // Jika dikosongkan (""), web akan mengambil data langsung dari Google Sheets (pastikan Sheet diset "Anyone with the link - Viewer")
  // Jika diisi, web bisa membaca Sheet PRIVATE sekaligus mengekstrak link PDF di tombol "VIEW" (SR & Kalibrasi).
  APPS_SCRIPT_URL: "",

  // 2. ID alat default jika web dibuka tanpa parameter ?id=... atau ?sheet=...
  DEFAULT_ID: "7982MR0042",

  // 3. Daftar pemetaan SYSTEM ID -> ID Spreadsheet Google
  // Tambahkan alat baru di sini jika ingin memakai URL pendek (?id=KODE_ALAT)
  ALAT_REGISTRY: {
    "7982MR0042": "1YR6lBer738FOqRzfXwV5V5pLXY2EX01jhKx3wwwY-H0"
    // Contoh tambahan alat berikutnya:
    // "7982CT0011": "ID_SPREADSHEET_CT_SCAN",
    // "7982XR0025": "ID_SPREADSHEET_XRAY"
  }
};