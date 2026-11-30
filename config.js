const CONFIG = {
  // URL Web App Google Apps Script
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbzB6pGHxq8p14iCdWVZ7H-jrLjtqRt5ZMd_VMqqHHzXen-660UhkbYr-nHfIgXdt8l_Pw/exec",

  // Pengaturan akses khusus Teknisi IPS
  IPS_AUTH: {
    // Ganti PIN ini sesuai kesepakatan tim IPS
    PIN: "2026",
    // Daftar nama teknisi IPS (bisa juga diketik bebas saat login)
    ENGINEERS: [
      "VERIKO",
      "NOPA",
      "HARY",
      "ALLADIN",
      "AVIN",
      "HARISHA",
      "FITRI J",
      "LILIK"
    ]
  },

  // ID alat default jika web dibuka tanpa parameter ?id=... atau ?sheet=...
  DEFAULT_ID: "7982MR0042",

  // Pemetaan SYSTEM ID / SERIAL NUMBER -> ID Spreadsheet Google
  ALAT_REGISTRY: {
    // Batch 1 & 2 (15 Alat)
    "7982MR0042": "1YR6lBer738FOqRzfXwV5V5pLXY2EX01jhKx3wwwY-H0",
    "7982CT0144": "1fUZdwQiJxxTiuZrU0QX15rXbs7rm3yemaB00UXr4Dvk",
    "US725D0603": "1DV3lXoYdXS__3KJbIhFl6bHyQU5rFjHUtODd6VJ-W8A",
    "LS70001383": "19646hnalFtOu-k2AlY_N0Zk-HxOzWyVNW1NcFYVRf6k",
    "21090252": "1fZQW_gKD6SO_U_x_75yxo4DM9T-jaZRh473iPxThhzI",
    "133-21-162-423": "19ZLsdI5bWnwPF2TZg4GSIrjx97yl3SXTFBmWliVT54A",
    "133-21-170-431": "1fIx3q6xmhQvhmPVrg6i7Stl7mQ5GlloSlwvPKqz3a90",
    "393-11-085-1530": "1IBv4acRiGyIiQdCdD3x47YuE8ACEi8xe1FgR3s1RLLc",
    "W2E11X2605": "1Cb42KnlyP8xlMiRlcDcoqcq09Jxpo6yxaHYG5Nl6jho",
    "ID190294": "1Wa1vLmbJtmKV8KxrhMNlUOjk8lFnMar4kvzTvtKC0yE",
    "100001310": "1wz4b7Vvyrv1oO_kewO4ESLhyYouv9dD_IRTRSqJ-DqY",
    "LDIM415": "1Ml4gDTKARaCQ9TdANqG-G6Pl7IDIYGO4wVkMpyxQcRY",
    "46912847": "1HbNO41cg-dTeSbW_Sj1bznGZsmjV3FJYwnIDDlKqh9k",
    "7982XR0849": "14ZRGbxocWwu0aySGDA_K5BZ1gy1Yto_BodcwxsdqxyY",
    "6772078": "1UdzHG3DNCzOQOVXUKc118lwrivPx4xI3L4nD_1w82uE",

    // Batch 3 (10 Alat)
    "16653090": "1RM64KxgpeAFwbhSwfa9J7U7QmJVZSNJymrt07xBPCJw",
    "730426": "1on9vONSQVOAwecN9ygkYtL2VKY-29l1kRwwTv18MbVw",
    "150C07100C": "1C2NnTfLK8ckNdRJ6iBCsc4NQZCKzgn64RHFIEoCsUmU",
    "727270": "1kY0f7ZH6oqlthYv6BGcHvDQW0m71rjFuzn5JXIDpnus",
    "59551638": "1lWjHoxmSyzvn2rRY14_7aIf0HTpCjw-kwB9kLTuCJjQ",
    "96831624": "1q6Jd62dYJ1X2S9l1dvyqI2svmYq4c5HS5ovLUMAIlUM",
    "164823": "10GxVCEZLLr5909GjGjaUeW8xQ_iDzV3DPLZvoDdjqrs",
    "103861": "1upvWGWwnRtY80uKqcrUVdG42DzEuWB8I6nYFKVMJWxI",
    "SKP17077967TA": "1M2uBbiaSvIuV5-aEDkGHUQ_qvgIWyDB-qtnkqOiw_4o",
    "5512XR0170": "1KIdZS_9HcHmo9fAmLbzlLAUgXEsATBXi46XhoPk8B0I"
  }
};