document.addEventListener("DOMContentLoaded", () => {
  lucide.createIcons();

  const params = new URLSearchParams(window.location.search);
  const queryId = params.get("id");
  const querySheet = params.get("sheet");

  // Tentukan Spreadsheet ID dari parameter ?sheet= atau pemetaan ?id= di config.js
  let spreadsheetId = querySheet;
  if (!spreadsheetId) {
    const lookupKey = (queryId || CONFIG.DEFAULT_ID || "").trim();
    spreadsheetId = CONFIG.ALAT_REGISTRY[lookupKey];
  }

  if (!spreadsheetId) {
    showError(
      `Kode alat "${queryId || "-"}" belum terdaftar di config.js dan parameter ?sheet= tidak ditemukan.`
    );
    return;
  }

  let allLogs = [];
  let sortNewest = true;

  loadAllData(spreadsheetId);

  async function loadAllData(sheetId) {
    try {
      let data;
      if (CONFIG.APPS_SCRIPT_URL && CONFIG.APPS_SCRIPT_URL.trim() !== "") {
        const res = await fetch(`${CONFIG.APPS_SCRIPT_URL}?sheetId=${encodeURIComponent(sheetId)}`);
        data = await res.json();
        if (data.error) throw new Error(data.error);
      } else {
        data = await fetchViaGviz(sheetId);
      }

      renderHeaderAndMeta(data.meta);
      allLogs = data.logs || [];
      renderLogs();
      renderSop(data.sop || []);
      setupQrModal(data.meta, queryId, querySheet);

      document.getElementById("loading-state").classList.add("hidden");
      document.getElementById("app-content").classList.remove("hidden");
      lucide.createIcons();
    } catch (err) {
      showError(
        `Tidak dapat membaca Spreadsheet. Pastikan akses Spreadsheet diset "Anyone with the link (Viewer)" atau isi APPS_SCRIPT_URL di config.js. Detail: ${err.message}`
      );
    }
  }

  // Ambil data langsung dari Google Sheets dengan headers=0 agar baris tidak bergeser
  async function fetchViaGviz(sheetId) {
    const parseGviz = async (sheetName) => {
      const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&headers=0&sheet=${encodeURIComponent(sheetName)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const jsonStr = text.substring(text.indexOf("{"), text.lastIndexOf("}") + 1);
      const parsed = JSON.parse(jsonStr);
      return parsed.table.rows.map((r) =>
        (r.c || []).map((cell) => (cell ? (cell.f || cell.v || "") : ""))
      );
    };

    const logRows = await parseGviz("Maintenance Log");
    let sopRows = [];
    try {
      sopRows = await parseGviz("SOP");
    } catch (_) {
      sopRows = [];
    }

    // Cari nilai sel tepat di bawah label header (NAMA ALAT, MERK, MODEL, dll.)
    const findBelowLabel = (rows, labelText, maxRow = 12) => {
      const target = labelText.toUpperCase();
      for (let r = 0; r < Math.min(rows.length, maxRow); r++) {
        const row = rows[r] || [];
        for (let c = 0; c < row.length; c++) {
          if (String(row[c] || "").trim().toUpperCase() === target) {
            const val =
              rows[r + 1] && rows[r + 1][c] !== undefined
                ? String(rows[r + 1][c]).trim()
                : "";
            return { row: r + 1, col: c, val };
          }
        }
      }
      return { row: -1, col: -1, val: "" };
    };

    // Cari judul RS & Unit di bagian atas
    let rsName = "RSUD dr. MOHAMAD SOEWANDHIE";
    let unitName = "INSTALASI PEMELIHARAAN SARANA MEDIS";
    for (let r = 0; r < Math.min(logRows.length, 5); r++) {
      for (const cell of logRows[r] || []) {
        const txt = String(cell || "").trim();
        if (/RSUD|RUMAH SAKIT/i.test(txt)) rsName = txt;
        if (/INSTALASI/i.test(txt)) unitName = txt;
      }
    }

    const kalInfo = findBelowLabel(logRows, "KALIBRASI");
    let kalAkhir = "";
    if (kalInfo.row !== -1 && logRows[kalInfo.row]) {
      const rowKal = logRows[kalInfo.row];
      // Cari tanggal akhir kalibrasi di sebelah kanan kolom KALIBRASI (lewati "S/D")
      for (let c = kalInfo.col + 1; c < rowKal.length; c++) {
        const cellVal = String(rowKal[c] || "").trim();
        if (cellVal && cellVal.toUpperCase() !== "S/D") {
          kalAkhir = cellVal;
          break;
        }
      }
    }

    const meta = {
      rs: rsName,
      unit: unitName,
      namaAlat: findBelowLabel(logRows, "NAMA ALAT").val || "-",
      merk: findBelowLabel(logRows, "MERK").val || "-",
      model: findBelowLabel(logRows, "MODEL").val || "-",
      year: findBelowLabel(logRows, "YEAR").val || "-",
      systemId: findBelowLabel(logRows, "SYSTEM ID").val || "-",
      noRegister: findBelowLabel(logRows, "NO REGISTER").val || "-",
      kalibrasiMulai: kalInfo.val || "",
      kalibrasiAkhir: kalAkhir || "",
      kalibrasiUrl: ""
    };

    // Cari baris header tabel ("Date") dan petakan indeks kolomnya secara dinamis
    let headerIdx = logRows.findIndex((r) =>
      (r || []).some((c) => String(c || "").trim().toLowerCase() === "date")
    );
    if (headerIdx === -1) headerIdx = 10;

    const headerRow = logRows[headerIdx] || [];
    const findCol = (name, fallback) => {
      const idx = headerRow.findIndex(
        (c) => String(c || "").trim().toLowerCase() === name.toLowerCase()
      );
      return idx !== -1 ? idx : fallback;
    };

    const colDate = findCol("date", 0);
    const colType = findCol("report type", 1);
    const colProblem = findCol("report problem", 2);
    const colSolution = findCol("solution", 3);
    const colStatus = findCol("system status", 7);
    const colEngineer = findCol("engineer", 9);
    const colSr = findCol("sr", 10);

    const logs = [];
    for (let i = headerIdx + 1; i < logRows.length; i++) {
      const r = logRows[i] || [];
      const dateStr = String(r[colDate] || "").trim();
      const problem = String(r[colProblem] || "").trim();
      const solution = String(r[colSolution] || "").trim();
      if (!dateStr && !problem && !solution) continue;

      logs.push({
        date: dateStr,
        type: String(r[colType] || "").trim(),
        problem,
        solution,
        status: String(r[colStatus] || "").trim(),
        engineer: String(r[colEngineer] || "").trim(),
        srLabel: String(r[colSr] || "").trim(),
        srUrl: ""
      });
    }

    // Ambil isi sheet SOP mulai setelah judul "STANDART OPERATIONAL PROCEDURE"
    const sop = [];
    let sopStart = 5;
    for (let i = 0; i < Math.min(sopRows.length, 10); i++) {
      if ((sopRows[i] || []).some((c) => /OPERATIONAL PROCEDURE/i.test(String(c || "")))) {
        sopStart = i + 1;
        break;
      }
    }
    for (let i = sopStart; i < sopRows.length; i++) {
      const line = (sopRows[i] || [])
        .map((c) => String(c || "").trim())
        .filter(Boolean)
        .join(" ");
      if (line) sop.push(line);
    }

    return { meta, logs, sop };
  }

  function renderHeaderAndMeta(meta) {
    document.getElementById("header-rs").textContent = meta.rs;
    document.getElementById("header-unit").textContent = meta.unit;
    document.getElementById("alat-nama").textContent = meta.namaAlat;
    document.getElementById("alat-merk").textContent = meta.merk;
    document.getElementById("alat-model").textContent = meta.model;
    document.getElementById("alat-year").textContent = meta.year;
    document.getElementById("alat-sysid").textContent = meta.systemId;
    document.getElementById("alat-noreg").textContent = meta.noRegister;
    document.title = `${meta.systemId} - ${meta.namaAlat}`;

    const kalText =
      meta.kalibrasiMulai && meta.kalibrasiAkhir
        ? `${meta.kalibrasiMulai} s/d ${meta.kalibrasiAkhir}`
        : meta.kalibrasiAkhir || "-";
    document.getElementById("alat-kalibrasi").textContent = kalText;

    // Cek masa berlaku kalibrasi
    const badge = document.getElementById("kalibrasi-badge");
    const expDate = parseIndoDate(meta.kalibrasiAkhir);
    if (expDate) {
      const now = new Date();
      const diffDays = Math.ceil((expDate - now) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/20 text-rose-200 border border-rose-400/30";
        badge.textContent = `Kalibrasi Kedaluwarsa (${Math.abs(diffDays)} hari lalu)`;
      } else if (diffDays <= 60) {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/30";
        badge.textContent = `Kalibrasi Segera Habis (${diffDays} hari lagi)`;
      } else {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30";
        badge.textContent = "Laik Pakai / Terkalibrasi";
      }
    }

    if (meta.kalibrasiUrl) {
      const btnKal = document.getElementById("btn-view-kalibrasi");
      btnKal.href = meta.kalibrasiUrl;
      btnKal.classList.remove("hidden");
    }
  }

  function renderLogs() {
    const keyword = document.getElementById("search-input").value.toLowerCase();
    const typeFilter = document.getElementById("filter-type").value;

    document.getElementById("count-log").textContent = allLogs.length;
    document.getElementById("stat-pm").textContent = allLogs.filter((l) =>
      l.type.toLowerCase().includes("pemeliharaan")
    ).length;
    document.getElementById("stat-cm").textContent = allLogs.filter((l) =>
      l.type.toLowerCase().includes("perbaikan")
    ).length;
    document.getElementById("stat-chk").textContent = allLogs.filter((l) =>
      l.type.toLowerCase().includes("pengecekan")
    ).length;

    let filtered = allLogs.filter((item) => {
      const matchType =
        typeFilter === "ALL" || item.type.toLowerCase() === typeFilter.toLowerCase();
      const matchSearch =
        !keyword ||
        item.problem.toLowerCase().includes(keyword) ||
        item.solution.toLowerCase().includes(keyword) ||
        item.engineer.toLowerCase().includes(keyword) ||
        item.date.toLowerCase().includes(keyword);
      return matchType && matchSearch;
    });

    const ordered = sortNewest ? [...filtered].reverse() : filtered;
    const container = document.getElementById("log-list");

    if (ordered.length === 0) {
      container.innerHTML = `<div class="bg-white rounded-xl p-8 text-center text-sm text-slate-500 border border-slate-200">Tidak ada catatan log yang sesuai filter.</div>`;
      return;
    }

    container.innerHTML = ordered
      .map((item) => {
        const typeColor = getTypeBadgeClass(item.type);
        const statusColor = item.status.toLowerCase().includes("ready")
          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
          : "bg-amber-50 text-amber-700 border-amber-200";

        const srButton = item.srUrl
          ? `<a href="${escapeHtml(item.srUrl)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2.5 py-1 rounded-lg">
               <i data-lucide="file-text" class="w-3.5 h-3.5"></i> Dokumen SR
             </a>`
          : item.srLabel
          ? `<span class="text-[11px] font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded">SR: ${escapeHtml(item.srLabel)}</span>`
          : "";

        return `
          <article class="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div class="flex items-center gap-2">
                <span class="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-md">
                  ${escapeHtml(item.date)}
                </span>
                <span class="text-xs font-semibold px-2.5 py-1 rounded-md border ${typeColor}">
                  ${escapeHtml(item.type || "Log")}
                </span>
              </div>
              <span class="text-xs font-semibold px-2.5 py-1 rounded-full border ${statusColor}">
                ${escapeHtml(item.status || "-")}
              </span>
            </div>

            <div class="grid sm:grid-cols-12 gap-3 text-sm">
              <div class="sm:col-span-4 bg-slate-50 p-3 rounded-lg border border-slate-100">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Report Problem / Kegiatan</span>
                <p class="font-semibold text-slate-900 whitespace-pre-line">${escapeHtml(item.problem)}</p>
              </div>
              <div class="sm:col-span-8 bg-slate-50/60 p-3 rounded-lg border border-slate-100">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Solution / Tindakan</span>
                <p class="text-slate-700 whitespace-pre-line leading-relaxed">${escapeHtml(item.solution)}</p>
              </div>
            </div>

            <div class="flex items-center justify-between pt-1 text-xs text-slate-500">
              <div class="flex items-center gap-1.5">
                <i data-lucide="user-check" class="w-3.5 h-3.5 text-slate-400"></i>
                <span>Engineer: <strong class="text-slate-700">${escapeHtml(item.engineer || "-")}</strong></span>
              </div>
              <div>${srButton}</div>
            </div>
          </article>
        `;
      })
      .join("");

    lucide.createIcons();
  }

  function renderSop(sopLines) {
    const container = document.getElementById("sop-content");
    if (!sopLines || sopLines.length === 0) {
      container.innerHTML = `<p class="text-slate-500">Data SOP belum tersedia pada sheet SOP.</p>`;
      return;
    }

    container.innerHTML = sopLines
      .map((line) => {
        const isMainTitle = line === line.toUpperCase() && line.length > 5;
        const isSection = /^\d+\./.test(line);
        if (isMainTitle) {
          return `<h4 class="font-bold text-base text-slate-900 pt-2">${escapeHtml(line)}</h4>`;
        }
        if (isSection) {
          return `<h5 class="font-bold text-sm text-teal-800 bg-teal-50 px-3 py-2 rounded-lg mt-3">${escapeHtml(line)}</h5>`;
        }
        return `<p class="pl-3 border-l-2 border-slate-200 text-slate-700">${escapeHtml(line)}</p>`;
      })
      .join("");
  }

  function setupQrModal(meta, queryId, querySheet) {
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const targetUrl = querySheet
      ? `${baseUrl}?sheet=${encodeURIComponent(querySheet)}`
      : `${baseUrl}?id=${encodeURIComponent(queryId || meta.systemId)}`;

    document.getElementById("qr-label-nama").textContent = `${meta.namaAlat} (${meta.merk} ${meta.model})`;
    document.getElementById("qr-label-id").textContent = `SYSTEM ID: ${meta.systemId}`;
    document.getElementById("qr-label-reg").textContent = `NO. REG: ${meta.noRegister}`;
    document.getElementById("qr-url-preview").textContent = targetUrl;

    const qrBox = document.getElementById("qrcode-box");
    qrBox.innerHTML = "";
    new QRCode(qrBox, {
      text: targetUrl,
      width: 170,
      height: 170,
      colorDark: "#0f172a",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
  }

  document.getElementById("search-input").addEventListener("input", renderLogs);
  document.getElementById("filter-type").addEventListener("change", renderLogs);
  document.getElementById("btn-sort").addEventListener("click", () => {
    sortNewest = !sortNewest;
    document.getElementById("sort-label").textContent = sortNewest ? "Terbaru" : "Terlama";
    renderLogs();
  });

  const tabLog = document.getElementById("tab-log");
  const tabSop = document.getElementById("tab-sop");
  const panelLog = document.getElementById("panel-log");
  const panelSop = document.getElementById("panel-sop");

  tabLog.addEventListener("click", () => {
    tabLog.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition bg-teal-600 text-white shadow-sm";
    tabSop.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition text-slate-600 hover:bg-slate-50";
    panelLog.classList.remove("hidden");
    panelSop.classList.add("hidden");
  });

  tabSop.addEventListener("click", () => {
    tabSop.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition bg-teal-600 text-white shadow-sm";
    tabLog.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition text-slate-600 hover:bg-slate-50";
    panelSop.classList.remove("hidden");
    panelLog.classList.add("hidden");
  });

  document.getElementById("btn-open-qr").addEventListener("click", () => {
    document.getElementById("qr-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-qr").addEventListener("click", () => {
    document.getElementById("qr-modal").classList.add("hidden");
  });
  document.getElementById("btn-print-qr").addEventListener("click", () => {
    window.print();
  });

  function getTypeBadgeClass(type) {
    const t = type.toLowerCase();
    if (t.includes("pemeliharaan")) return "bg-blue-50 text-blue-700 border-blue-200";
    if (t.includes("perbaikan")) return "bg-amber-50 text-amber-700 border-amber-200";
    if (t.includes("pengecekan")) return "bg-purple-50 text-purple-700 border-purple-200";
    return "bg-slate-100 text-slate-700 border-slate-200";
  }

  function parseIndoDate(str) {
    if (!str) return null;
    const months = {
      jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5,
      jul: 6, agu: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, des: 11, dec: 11
    };
    const parts = str.split(/[-\/\s]+/);
    if (parts.length !== 3) return null;
    const day = parseInt(parts[0], 10);
    const mon = months[parts[1].toLowerCase().slice(0, 3)];
    const year = parseInt(parts[2], 10);
    if (isNaN(day) || mon === undefined || isNaN(year)) return null;
    return new Date(year, mon, day);
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text || "";
    return div.innerHTML;
  }

  function showError(msg) {
    document.getElementById("loading-state").classList.add("hidden");
    document.getElementById("error-state").classList.remove("hidden");
    document.getElementById("error-message").textContent = msg;
    lucide.createIcons();
  }
});