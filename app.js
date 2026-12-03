document.addEventListener("DOMContentLoaded", () => {
  if (typeof lucide !== "undefined" && lucide.createIcons) {
    lucide.createIcons();
  }

  const SESSION_KEY = "IPS_MEDIS_SESSION_V1";
  const params = new URLSearchParams(window.location.search);
  const queryId = params.get("id");
  const querySheet = params.get("sheet");

  let spreadsheetId = querySheet;
  if (!spreadsheetId) {
    const lookupKey = (queryId || (typeof CONFIG !== "undefined" && CONFIG.DEFAULT_ID) || "").trim();
    spreadsheetId = typeof CONFIG !== "undefined" && CONFIG.ALAT_REGISTRY ? CONFIG.ALAT_REGISTRY[lookupKey] : "";
  }

  if (!spreadsheetId) {
    showError(
      `Kode alat "${queryId || "-"}" belum terdaftar di config.js dan parameter ?sheet= tidak ditemukan.`
    );
    return;
  }

  let allLogs = [];
  let allParts = [];
  let currentMeta = null;
  let currentQrJpgDataUrl = "";
  let currentQrFilename = "QR_ALAT.jpg";
  let sortNewest = true;

  function el(id) {
    return document.getElementById(id);
  }

  function setText(id, val) {
    const node = el(id);
    if (node) node.textContent = val == null ? "" : String(val);
  }

  function refreshIcons() {
    if (typeof lucide !== "undefined" && lucide.createIcons) {
      lucide.createIcons();
    }
  }

  initEngineerDatalist();
  syncIpsSessionUi();
  loadAllData(spreadsheetId);

  function getIpsSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const expectedPin = String((typeof CONFIG !== "undefined" && CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.PIN) || "");
      if (parsed && parsed.pin === expectedPin && parsed.engineer) {
        return parsed;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function initEngineerDatalist() {
    const listEl = el("engineer-datalist");
    if (!listEl) return;
    const engineers = (typeof CONFIG !== "undefined" && CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.ENGINEERS) || [];
    listEl.innerHTML = engineers.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
  }

  function syncIpsSessionUi() {
    const session = getIpsSession();
    const sessionBar = el("ips-session-bar");
    const authLabel = el("ips-auth-label");
    const panelAddPartBtn = el("btn-panel-input-part");

    if (session) {
      if (sessionBar) sessionBar.classList.remove("hidden");
      if (panelAddPartBtn) panelAddPartBtn.classList.remove("hidden");
      setText("ips-active-engineer", session.engineer);
      setText("ips-auth-label", `IPS: ${session.engineer}`);
    } else {
      if (sessionBar) sessionBar.classList.add("hidden");
      if (panelAddPartBtn) panelAddPartBtn.classList.add("hidden");
      if (authLabel) authLabel.textContent = "Login IPS";
    }
    refreshIcons();
  }

  async function loadAllData(sheetId) {
    try {
      let data = null;
      const scriptUrl = (typeof CONFIG !== "undefined" && CONFIG.APPS_SCRIPT_URL ? CONFIG.APPS_SCRIPT_URL : "").trim();
      const isValidScriptUrl =
        scriptUrl.startsWith("https://script.google.com/") && scriptUrl.endsWith("/exec");

      if (isValidScriptUrl) {
        try {
          const res = await fetch(`${scriptUrl}?sheetId=${encodeURIComponent(sheetId)}`);
          const json = await res.json();
          if (json && json.error) throw new Error(json.error);
          data = json;
        } catch (scriptErr) {
          console.warn("Apps Script gagal diakses, beralih ke gviz:", scriptErr);
          data = await fetchViaGviz(sheetId);
          showWarningBanner(
            `Koneksi ke Apps Script gagal (${scriptErr.message}). Pastikan Deploy Web App diset "Who has access: Anyone" dan gunakan URL /exec agar tombol VIEW dan Input Case/Part aktif.`
          );
        }
      } else {
        data = await fetchViaGviz(sheetId);
      }

      if (!data || !data.meta) {
        throw new Error("Struktur data dari sumber tidak valid.");
      }

      currentMeta = data.meta;
      renderHeaderAndMeta(data.meta);
      allLogs = Array.isArray(data.logs) ? data.logs : [];
      allParts = Array.isArray(data.parts) ? data.parts : [];
      renderLogs();
      renderParts();
      renderSop(Array.isArray(data.sop) ? data.sop : []);
      setupQrModal(data.meta, queryId, querySheet);

      if (el("loading-state")) el("loading-state").classList.add("hidden");
      if (el("app-content")) el("app-content").classList.remove("hidden");
      refreshIcons();
    } catch (err) {
      showError(
        `Tidak dapat membaca Spreadsheet. Pastikan akses Spreadsheet diset "Anyone with the link (Viewer)" atau periksa APPS_SCRIPT_URL di config.js. Detail: ${err && err.message ? err.message : err}`
      );
    }
  }

  async function fetchViaGviz(sheetId) {
    const parseGviz = async (sheetName) => {
      const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&headers=0&sheet=${encodeURIComponent(sheetName)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.includes('"status":"error"')) throw new Error(`Sheet ${sheetName} tidak ditemukan`);
      const jsonStr = text.substring(text.indexOf("{"), text.lastIndexOf("}") + 1);
      const parsed = JSON.parse(jsonStr);
      return (parsed.table.rows || []).map((r) =>
        (r.c || []).map((cell) => (cell ? (cell.f || cell.v || "") : ""))
      );
    };

    let logRows = null;
    for (const candidate of ["Maintenance Log", "SERVICE LOG"]) {
      try {
        logRows = await parseGviz(candidate);
        if (logRows && logRows.length > 0) break;
      } catch (_) {}
    }
    if (!logRows) throw new Error("Tab 'Maintenance Log' atau 'SERVICE LOG' tidak ditemukan.");

    let sopRows = [];
    try {
      sopRows = await parseGviz("SOP");
    } catch (_) {
      sopRows = [];
    }

    let partRows = [];
    try {
      partRows = await parseGviz("Part");
    } catch (_) {
      partRows = [];
    }

    const cleanVal = (v) => (v === "-" || v === "—" ? "" : v);

    const findBelowLabel = (rows, labelNames, maxRow = 13) => {
      const targets = (Array.isArray(labelNames) ? labelNames : [labelNames]).map((s) =>
        s.toUpperCase().trim()
      );
      for (let r = 0; r < Math.min(rows.length, maxRow); r++) {
        const row = rows[r] || [];
        for (let c = 0; c < row.length; c++) {
          const cellText = String(row[c] || "").trim().toUpperCase();
          if (targets.includes(cellText)) {
            for (let nr = r + 1; nr < Math.min(rows.length, r + 4); nr++) {
              const val = rows[nr] && rows[nr][c] !== undefined ? String(rows[nr][c]).trim() : "";
              if (val) return { labelRow: r, row: nr, col: c, val };
            }
            return { labelRow: r, row: r + 1, col: c, val: "" };
          }
        }
      }
      return { labelRow: -1, row: -1, col: -1, val: "" };
    };

    const findSpanRange = (rows, labelText, maxRow = 13) => {
      const info = findBelowLabel(rows, labelText, maxRow);
      if (info.row === -1 || !rows[info.row]) return { start: "", end: "" };
      const rVals = rows[info.row];
      let endVal = "";
      for (let c = info.col + 1; c < rVals.length; c++) {
        const v = String(rVals[c] || "").trim();
        if (!v) continue;
        if (v.toUpperCase() === "S/D") {
          for (let k = c + 1; k < rVals.length; k++) {
            const afterSd = String(rVals[k] || "").trim();
            if (afterSd) {
              endVal = afterSd;
              break;
            }
          }
          break;
        }
        break;
      }
      return { start: cleanVal(info.val), end: cleanVal(endVal) };
    };

    let rsName = "RSUD dr. MOHAMAD SOEWANDHIE";
    let unitName = "INSTALASI PEMELIHARAAN SARANA MEDIS";
    for (let r = 0; r < Math.min(logRows.length, 5); r++) {
      for (const cell of logRows[r] || []) {
        const txt = String(cell || "").trim();
        if (/RSUD|RUMAH SAKIT/i.test(txt)) rsName = txt;
        if (/INSTALASI/i.test(txt)) unitName = txt;
      }
    }

    const kal = findSpanRange(logRows, "KALIBRASI");
    const uji = findSpanRange(logRows, "UJI KESESUAIAN");
    const bapeten = findSpanRange(logRows, "IZIN BAPETEN");

    const meta = {
      rs: rsName,
      unit: unitName,
      namaAlat: cleanVal(findBelowLabel(logRows, "NAMA ALAT").val) || "-",
      merk: cleanVal(findBelowLabel(logRows, "MERK").val) || "-",
      model: cleanVal(findBelowLabel(logRows, ["MODEL", "TYPE"]).val) || "-",
      year: cleanVal(findBelowLabel(logRows, "YEAR").val) || "",
      systemId: cleanVal(findBelowLabel(logRows, ["SYSTEM ID", "SERIAL NUMBER"]).val) || "-",
      noRegister: cleanVal(findBelowLabel(logRows, "NO REGISTER").val) || "",
      ruangan: cleanVal(findBelowLabel(logRows, "RUANGAN").val) || "",
      kalibrasiMulai: kal.start || "",
      kalibrasiAkhir: kal.end || "",
      kalibrasiUrl: "",
      ujiMulai: uji.start || "",
      ujiAkhir: uji.end || "",
      ujiUrl: "",
      bapetenMulai: bapeten.start || "",
      bapetenAkhir: bapeten.end || "",
      bapetenUrl: "",
      insertTube: cleanVal(findBelowLabel(logRows, "INSERT TUBE").val) || "",
      insertTubeModel: cleanVal(findBelowLabel(logRows, "INSERT TUBE MODEL").val) || "",
      insertTubeSn: cleanVal(findBelowLabel(logRows, "SERIAL NUMBER INSERT TUBE").val) || ""
    };

    let headerIdx = logRows.findIndex((r) =>
      (r || []).some((c) => String(c || "").trim().toLowerCase() === "date")
    );

    let dataStartIdx = headerIdx + 1;
    let colDate = 0, colType = 1, colProblem = 2, colSolution = 3, colStatus = 7, colEngineer = 9, colSr = 10;

    if (headerIdx !== -1) {
      const headerRow = logRows[headerIdx] || [];
      const findCol = (name, fallback) => {
        const idx = headerRow.findIndex(
          (c) => String(c || "").trim().toLowerCase() === name.toLowerCase()
        );
        return idx !== -1 ? idx : fallback;
      };
      colDate = findCol("date", 0);
      colType = findCol("report type", 1);
      colProblem = findCol("report problem", 2);
      colSolution = findCol("solution", 3);
      colStatus = findCol("system status", 7);
      colEngineer = findCol("engineer", 9);
      colSr = findCol("sr", 10);
    } else {
      dataStartIdx = logRows.findIndex(
        (r, idx) => idx >= 6 && /^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(String((r || [])[0] || "").trim())
      );
      if (dataStartIdx === -1) dataStartIdx = 9;
    }

    const logs = [];
    for (let i = dataStartIdx; i < logRows.length; i++) {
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

    const parts = [];
    for (let i = 1; i < partRows.length; i++) {
      const r = partRows[i] || [];
      const noVal = String(r[0] || "").trim();
      const namaPart = String(r[1] || "").trim();
      const partNumber = String(r[2] || "").trim();
      const status = String(r[3] || "").trim();
      const keterangan = String(r[4] || "").trim();
      const tanggalPasang = String(r[5] || "").trim();
      if (!namaPart && !partNumber && !status && !keterangan) continue;
      parts.push({
        no: noVal || String(parts.length + 1),
        namaPart,
        partNumber,
        status,
        keterangan,
        tanggalPasang
      });
    }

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

    return { meta, logs, parts, sop };
  }

  function renderHeaderAndMeta(meta) {
    setText("header-rs", meta.rs);
    setText("header-unit", meta.unit);
    setText("alat-nama", meta.namaAlat);
    setText("alat-merk", meta.merk);
    setText("alat-model", meta.model);
    setText("alat-sysid", meta.systemId);
    document.title = `${meta.systemId} - ${meta.namaAlat}`;

    const badgeRuangan = el("badge-ruangan");
    if (badgeRuangan) {
      if (meta.ruangan) {
        badgeRuangan.classList.remove("hidden");
        setText("alat-ruangan", meta.ruangan);
      } else {
        badgeRuangan.classList.add("hidden");
      }
    }

    toggleField("box-year", "alat-year", meta.year);
    toggleField("box-noreg", "alat-noreg", meta.noRegister);

    const kalText =
      meta.kalibrasiMulai && meta.kalibrasiAkhir
        ? `${meta.kalibrasiMulai} s/d ${meta.kalibrasiAkhir}`
        : meta.kalibrasiMulai || meta.kalibrasiAkhir || "";
    toggleDocBox("box-kalibrasi", "alat-kalibrasi", kalText, "btn-view-kalibrasi", meta.kalibrasiUrl);

    const ujiText =
      meta.ujiMulai && meta.ujiAkhir
        ? `${meta.ujiMulai} s/d ${meta.ujiAkhir}`
        : meta.ujiMulai || meta.ujiAkhir || "";
    toggleDocBox("box-uji", "alat-uji", ujiText, "btn-view-uji", meta.ujiUrl);

    const bapetenText =
      meta.bapetenMulai && meta.bapetenAkhir
        ? `${meta.bapetenMulai} s/d ${meta.bapetenAkhir}`
        : meta.bapetenMulai || meta.bapetenAkhir || "";
    toggleDocBox("box-bapeten", "alat-bapeten", bapetenText, "btn-view-bapeten", meta.bapetenUrl);

    const hasTube = meta.insertTube || meta.insertTubeModel || meta.insertTubeSn;
    const boxTube = el("box-tube");
    if (boxTube) {
      if (hasTube) {
        boxTube.classList.remove("hidden");
        setText("tube-merk", meta.insertTube || "-");
        setText("tube-model", meta.insertTubeModel || "-");
        setText("tube-sn", meta.insertTubeSn || "-");
      } else {
        boxTube.classList.add("hidden");
      }
    }
  }

  function toggleField(boxId, textId, value) {
    const box = el(boxId);
    if (!box) return;
    if (value && String(value).trim() !== "") {
      box.classList.remove("hidden");
      setText(textId, value);
    } else {
      box.classList.add("hidden");
    }
  }

  function toggleLink(btnId, url) {
    const btn = el(btnId);
    if (!btn) return;
    if (url && String(url).trim() !== "") {
      btn.href = url;
      btn.classList.remove("hidden");
    } else {
      btn.classList.add("hidden");
    }
  }

  function toggleDocBox(boxId, textId, textVal, btnId, url) {
    const box = el(boxId);
    if (!box) return;
    if (textVal && String(textVal).trim() !== "") {
      box.classList.remove("hidden");
      setText(textId, textVal);
      toggleLink(btnId, url);
    } else {
      box.classList.add("hidden");
    }
  }

  function renderLogs() {
    const searchEl = el("search-input");
    const filterEl = el("filter-type");
    const container = el("log-list");
    if (!container) return;

    const keyword = searchEl ? searchEl.value.toLowerCase() : "";
    const typeFilter = filterEl ? filterEl.value : "ALL";

    setText("count-log", allLogs.length);

    const filtered = allLogs.filter((item) => {
      const t = String(item.type || "").toLowerCase();
      let matchType = typeFilter === "ALL";
      if (!matchType) {
        if (typeFilter === "Install") matchType = t.includes("instal");
        else if (typeFilter === "Kalibrasi") {
          matchType = t.includes("kalibrasi") || t.includes("ukes") || t.includes("kesesuaian");
        } else matchType = t.includes(typeFilter.toLowerCase());
      }
      const matchSearch =
        !keyword ||
        String(item.problem || "").toLowerCase().includes(keyword) ||
        String(item.solution || "").toLowerCase().includes(keyword) ||
        String(item.engineer || "").toLowerCase().includes(keyword) ||
        String(item.date || "").toLowerCase().includes(keyword);
      return matchType && matchSearch;
    });

    const ordered = sortNewest ? [...filtered].reverse() : filtered;

    if (ordered.length === 0) {
      container.innerHTML = `<div class="bg-white rounded-xl p-8 text-center text-sm text-slate-500 border border-slate-200">Tidak ada catatan log yang sesuai filter.</div>`;
      return;
    }

    container.innerHTML = ordered
      .map((item) => {
        const typeColor = getTypeBadgeClass(item.type || "");
        const sLower = String(item.status || "").toLowerCase();
        const isGoodStatus =
          (sLower.includes("ready") && !sLower.includes("not ready")) ||
          sLower.includes("laik pakai");
        const statusColor = isGoodStatus
          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
          : "bg-amber-50 text-amber-700 border-amber-200";

        const srButton = item.srUrl
          ? `<a href="${escapeHtml(item.srUrl)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 px-3 py-1.5 rounded-lg shadow-xs transition">
               <i data-lucide="file-text" class="w-3.5 h-3.5"></i> Dokumen SR
             </a>`
          : item.srLabel && item.srLabel !== "-"
          ? `<span class="text-[11px] font-medium text-slate-400 bg-slate-100 px-2.5 py-1 rounded-md">SR: ${escapeHtml(item.srLabel)}</span>`
          : "";

        return `
          <article class="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-3 hover:border-blue-200 transition">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div class="flex items-center gap-2">
                <span class="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-md">
                  ${escapeHtml(item.date || "")}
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
              <div class="sm:col-span-4 bg-slate-50/90 p-3 rounded-lg border border-slate-100">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Report Problem / Kegiatan</span>
                <p class="font-semibold text-slate-900 whitespace-pre-line">${escapeHtml(item.problem || "")}</p>
              </div>
              <div class="sm:col-span-8 bg-blue-50/30 p-3 rounded-lg border border-blue-100/70">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Solution / Tindakan</span>
                <p class="text-slate-700 whitespace-pre-line leading-relaxed">${escapeHtml(item.solution || "")}</p>
              </div>
            </div>

            <div class="flex items-center justify-between pt-1 text-xs text-slate-500">
              <div class="flex items-center gap-1.5">
                <i data-lucide="user-check" class="w-3.5 h-3.5 text-blue-600"></i>
                <span>Engineer: <strong class="text-slate-700">${escapeHtml(item.engineer || "-")}</strong></span>
              </div>
              <div>${srButton}</div>
            </div>
          </article>
        `;
      })
      .join("");

    refreshIcons();
  }

  function renderParts() {
    const searchEl = el("part-search-input");
    const statusEl = el("part-filter-status");
    const container = el("part-list");
    if (!container) return;

    const keyword = searchEl ? searchEl.value.toLowerCase() : "";
    const statusFilter = statusEl ? statusEl.value : "ALL";

    setText("count-part", allParts.length);

    const filtered = allParts.filter((p) => {
      const st = String(p.status || "").trim().toLowerCase();
      const matchStatus =
        statusFilter === "ALL" || st === statusFilter.toLowerCase();
      const matchSearch =
        !keyword ||
        String(p.namaPart || "").toLowerCase().includes(keyword) ||
        String(p.partNumber || "").toLowerCase().includes(keyword) ||
        String(p.keterangan || "").toLowerCase().includes(keyword);
      return matchStatus && matchSearch;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="bg-white rounded-xl p-8 text-center text-sm text-slate-500 border border-slate-200">Belum ada data part pada tab Part.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((p, idx) => {
        const isInstalled = String(p.status || "").trim().toLowerCase() === "dipasang";
        const badgeClass = isInstalled
          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
          : "bg-rose-50 text-rose-700 border-rose-200";

        return `
          <article class="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div class="flex items-center gap-2">
                <span class="text-xs font-bold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-md">
                  #${escapeHtml(p.no || String(idx + 1))}
                </span>
                <h4 class="font-bold text-slate-900 text-sm sm:text-base">${escapeHtml(p.namaPart || "-")}</h4>
              </div>
              <span class="text-xs font-semibold px-2.5 py-1 rounded-full border ${badgeClass}">
                ${escapeHtml(p.status || "-")}
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs sm:text-sm">
              <div class="bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                <span class="text-[11px] text-slate-400 block">Part Number</span>
                <strong class="font-mono text-slate-800">${escapeHtml(p.partNumber || "-")}</strong>
              </div>
              <div class="bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                <span class="text-[11px] text-slate-400 block">Tanggal Pasang</span>
                <strong class="text-slate-800">${escapeHtml(p.tanggalPasang || "-")}</strong>
              </div>
              <div class="bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                <span class="text-[11px] text-slate-400 block">Keterangan (Kondisi)</span>
                <strong class="text-slate-800 whitespace-pre-line">${escapeHtml(p.keterangan || "-")}</strong>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    refreshIcons();
  }

  function renderSop(sopLines) {
    const container = el("sop-content");
    if (!container) return;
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
          return `<h5 class="font-bold text-sm text-blue-900 bg-blue-50 border-l-4 border-blue-600 px-3 py-2 rounded-r-lg mt-3">${escapeHtml(line)}</h5>`;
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

    setText("qr-url-preview", targetUrl);

    const safeCode = String(queryId || meta.systemId || "ALAT").replace(/[^a-zA-Z0-9_-]/g, "_");
    currentQrFilename = `QR_${safeCode}.jpg`;

    const qrSource = el("qrcode-source");
    if (!qrSource || typeof QRCode === "undefined") return;
    qrSource.innerHTML = "";
    new QRCode(qrSource, {
      text: targetUrl,
      width: 560,
      height: 560,
      colorDark: "#0B1E3B",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.H
    });

    setTimeout(() => {
      const qrCanvas = qrSource.querySelector("canvas");
      const qrImgEl = qrSource.querySelector("img");
      const previewImg = el("qr-jpg-preview");
      if (qrCanvas) {
        currentQrJpgDataUrl = buildStickerJpgDataUrl(meta, qrCanvas);
        if (previewImg) previewImg.src = currentQrJpgDataUrl;
      } else if (qrImgEl && qrImgEl.src) {
        const tempImg = new Image();
        tempImg.onload = () => {
          currentQrJpgDataUrl = buildStickerJpgDataUrl(meta, tempImg);
          if (previewImg) previewImg.src = currentQrJpgDataUrl;
        };
        tempImg.src = qrImgEl.src;
      }
    }, 60);
  }

  function buildStickerJpgDataUrl(meta, qrSourceDrawable) {
    const W = 900;
    const headerH = 145;
    const qrSize = 540;
    const qrX = (W - qrSize) / 2;
    const qrY = 195;

    const tempCanvas = document.createElement("canvas");
    const tempCtx = tempCanvas.getContext("2d");
    const deviceTitle = `${meta.namaAlat || "-"} (${[meta.merk, meta.model].filter(Boolean).join(" ")})`.trim();
    tempCtx.font = "bold 32px Arial, sans-serif";
    const titleLines = wrapCanvasText(tempCtx, deviceTitle, W - 120, 2);

    const dividerY = 785;
    const titleStartY = 838;
    const lineHeight = 42;
    const afterTitleY = titleStartY + titleLines.length * lineHeight;

    const idY = afterTitleY + 18;
    const scanY = idY + 58; // Jarak dari ID/SN ke tulisan Scan QR (bisa diubah sesuai selera)
    const H = scanY + 55;   // Tinggi stiker otomatis menyesuaikan isi

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);

    const grad = ctx.createLinearGradient(0, 0, W, headerH);
    grad.addColorStop(0, "#0B1E3B");
    grad.addColorStop(1, "#163B6B");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, headerH);

    ctx.fillStyle = "#2563EB";
    ctx.fillRect(0, headerH, W, 10);

    ctx.strokeStyle = "#0B1E3B";
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.font = "bold 30px Arial, sans-serif";
    ctx.fillText("IPS MEDIS - RSUD dr. M. SOEWANDHIE", W / 2, 64);

    ctx.fillStyle = "#93C5FD";
    ctx.font = "bold 20px Arial, sans-serif";
    ctx.fillText("IDENTITAS & SERVICE LOG PERALATAN MEDIS", W / 2, 108);

    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#CBD5E1";
    ctx.lineWidth = 3;
    ctx.fillRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);
    ctx.strokeRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);

    ctx.drawImage(qrSourceDrawable, qrX, qrY, qrSize, qrSize);

    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(80, dividerY);
    ctx.lineTo(W - 80, dividerY);
    ctx.stroke();

    ctx.fillStyle = "#0F172A";
    ctx.font = "bold 32px Arial, sans-serif";
    let textY = titleStartY;
    titleLines.forEach((line) => {
      ctx.fillText(line, W / 2, textY);
      textY += lineHeight;
    });

    const idText = `ID / SN: ${meta.systemId || "-"}`;
    ctx.fillStyle = "#1D4ED8";
    ctx.font = "bold 30px 'Courier New', monospace";
    ctx.fillText(idText, W / 2, idY);

    ctx.fillStyle = "#64748B";
    ctx.font = "600 19px Arial, sans-serif";
    ctx.fillText("Scan QR untuk melihat riwayat servis & SOP alat", W / 2, scanY);

    return canvas.toDataURL("image/jpeg", 0.95);
  }

  function wrapCanvasText(ctx, text, maxWidth, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let current = "";

    for (let i = 0; i < words.length; i++) {
      const test = current ? `${current} ${words[i]}` : words[i];
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = words[i];
        if (lines.length === maxLines) break;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    return lines;
  }

  function downloadQrJpg() {
    if (!currentQrJpgDataUrl) return;
    const link = document.createElement("a");
    link.href = currentQrJpgDataUrl;
    link.download = currentQrFilename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // Event Filter, Sort & Tabs
  if (el("search-input")) el("search-input").addEventListener("input", renderLogs);
  if (el("filter-type")) el("filter-type").addEventListener("change", renderLogs);
  if (el("part-search-input")) el("part-search-input").addEventListener("input", renderParts);
  if (el("part-filter-status")) el("part-filter-status").addEventListener("change", renderParts);

  if (el("btn-sort")) {
    el("btn-sort").addEventListener("click", () => {
      sortNewest = !sortNewest;
      setText("sort-label", sortNewest ? "Terbaru" : "Terlama");
      renderLogs();
    });
  }

  const tabLog = el("tab-log");
  const tabPart = el("tab-part");
  const tabSop = el("tab-sop");
  const panelLog = el("panel-log");
  const panelPart = el("panel-part");
  const panelSop = el("panel-sop");

  const inactiveTabClass = "py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition text-slate-600 hover:bg-slate-50";
  const activeTabClass = "py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition bg-blue-700 text-white shadow-sm";

  function activateTab(target) {
    if (tabLog) tabLog.className = target === "log" ? activeTabClass : inactiveTabClass;
    if (tabPart) tabPart.className = target === "part" ? activeTabClass : inactiveTabClass;
    if (tabSop) tabSop.className = target === "sop" ? activeTabClass : inactiveTabClass;

    if (panelLog) panelLog.classList.toggle("hidden", target !== "log");
    if (panelPart) panelPart.classList.toggle("hidden", target !== "part");
    if (panelSop) panelSop.classList.toggle("hidden", target !== "sop");
    refreshIcons();
  }

  if (tabLog) tabLog.addEventListener("click", () => activateTab("log"));
  if (tabPart) tabPart.addEventListener("click", () => activateTab("part"));
  if (tabSop) tabSop.addEventListener("click", () => activateTab("sop"));

  // Event Modal QR & Download JPG
  if (el("btn-open-qr")) {
    el("btn-open-qr").addEventListener("click", () => {
      if (el("qr-modal")) el("qr-modal").classList.remove("hidden");
      refreshIcons();
    });
  }
  if (el("btn-close-qr")) {
    el("btn-close-qr").addEventListener("click", () => {
      if (el("qr-modal")) el("qr-modal").classList.add("hidden");
    });
  }
  if (el("btn-download-qr-jpg")) el("btn-download-qr-jpg").addEventListener("click", downloadQrJpg);
  if (el("btn-print-qr")) el("btn-print-qr").addEventListener("click", () => window.print());

  // Event Login IPS
  const loginModal = el("login-modal");
  const loginForm = el("login-form");
  const loginError = el("login-error");

  if (el("btn-ips-auth")) {
    el("btn-ips-auth").addEventListener("click", () => {
      const existing = getIpsSession();
      if (existing) {
        openCaseModal();
        return;
      }
      if (loginError) loginError.classList.add("hidden");
      if (el("login-pin-input")) el("login-pin-input").value = "";
      if (loginModal) loginModal.classList.remove("hidden");
      refreshIcons();
    });
  }

  if (el("btn-close-login")) {
    el("btn-close-login").addEventListener("click", () => {
      if (loginModal) loginModal.classList.add("hidden");
    });
  }

  if (loginForm) {
    loginForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const engineer = (el("login-engineer-input") ? el("login-engineer-input").value : "").trim().toUpperCase();
      const pin = (el("login-pin-input") ? el("login-pin-input").value : "").trim();
      const expectedPin = String((typeof CONFIG !== "undefined" && CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.PIN) || "");

      if (!expectedPin || pin !== expectedPin) {
        if (loginError) loginError.classList.remove("hidden");
        return;
      }

      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ engineer, pin }));
      if (loginError) loginError.classList.add("hidden");
      if (loginModal) loginModal.classList.add("hidden");
      syncIpsSessionUi();
      openCaseModal();
    });
  }

  if (el("btn-logout-ips")) {
    el("btn-logout-ips").addEventListener("click", () => {
      sessionStorage.removeItem(SESSION_KEY);
      syncIpsSessionUi();
    });
  }

  // Event Input Case Baru
  const caseModal = el("case-modal");
  const caseForm = el("case-form");
  const caseFeedback = el("case-feedback");

  if (el("btn-open-case")) el("btn-open-case").addEventListener("click", openCaseModal);
  if (el("btn-close-case")) el("btn-close-case").addEventListener("click", () => caseModal && caseModal.classList.add("hidden"));
  if (el("btn-cancel-case")) el("btn-cancel-case").addEventListener("click", () => caseModal && caseModal.classList.add("hidden"));

  function openCaseModal() {
    const session = getIpsSession();
    if (!session) {
      if (loginModal) loginModal.classList.remove("hidden");
      return;
    }

    if (caseFeedback) caseFeedback.classList.add("hidden");
    const todayIso = new Date().toISOString().slice(0, 10);
    if (el("case-date")) el("case-date").value = todayIso;
    if (el("case-engineer")) el("case-engineer").value = session.engineer;
    setText(
      "case-alat-info",
      currentMeta
        ? `${currentMeta.namaAlat} (${currentMeta.merk} ${currentMeta.model}) • ${currentMeta.systemId}`
        : spreadsheetId
    );

    if (caseModal) caseModal.classList.remove("hidden");
    refreshIcons();
  }

  // Event Input Part Baru
  const partModal = el("part-modal");
  const partForm = el("part-form");
  const partFeedback = el("part-feedback");

  if (el("btn-open-part")) el("btn-open-part").addEventListener("click", openPartModal);
  if (el("btn-panel-input-part")) el("btn-panel-input-part").addEventListener("click", openPartModal);
  if (el("btn-close-part")) el("btn-close-part").addEventListener("click", () => partModal && partModal.classList.add("hidden"));
  if (el("btn-cancel-part")) el("btn-cancel-part").addEventListener("click", () => partModal && partModal.classList.add("hidden"));

  function openPartModal() {
    const session = getIpsSession();
    if (!session) {
      if (loginModal) loginModal.classList.remove("hidden");
      return;
    }

    if (partFeedback) partFeedback.classList.add("hidden");
    if (el("part-tgl-pasang")) el("part-tgl-pasang").value = "";
    setText(
      "part-alat-info",
      currentMeta
        ? `${currentMeta.namaAlat} (${currentMeta.merk} ${currentMeta.model}) • ${currentMeta.systemId}`
        : spreadsheetId
    );

    if (partModal) partModal.classList.remove("hidden");
    refreshIcons();
  }

  function formatDisplayDate(isoDateStr) {
    if (!isoDateStr) return "";
    const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const parts = String(isoDateStr || "").split("-");
    if (parts.length === 3) {
      const day = String(parseInt(parts[2], 10));
      const mIdx = parseInt(parts[1], 10) - 1;
      const year = parts[0];
      if (months[mIdx]) return `${day}-${months[mIdx]}-${year}`;
    }
    return isoDateStr;
  }

  if (caseForm) {
    caseForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const session = getIpsSession();
      if (!session) {
        if (caseModal) caseModal.classList.add("hidden");
        if (loginModal) loginModal.classList.remove("hidden");
        return;
      }

      const scriptUrl = (typeof CONFIG !== "undefined" && CONFIG.APPS_SCRIPT_URL ? CONFIG.APPS_SCRIPT_URL : "").trim();
      if (!scriptUrl.startsWith("https://script.google.com/") || !scriptUrl.endsWith("/exec")) {
        showCaseFeedback("URL Apps Script belum terpasang di config.js.", true);
        return;
      }

      const submitBtn = el("btn-submit-case");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<span>Menyimpan...</span>`;
      }
      if (caseFeedback) caseFeedback.classList.add("hidden");

      const payload = {
        action: "addCase",
        pin: session.pin,
        sheetId: spreadsheetId,
        date: formatDisplayDate(el("case-date") ? el("case-date").value : ""),
        type: (el("case-type") ? el("case-type").value : "Perbaikan").trim(),
        problem: (el("case-problem") ? el("case-problem").value : "").trim(),
        solution: (el("case-solution") ? el("case-solution").value : "").trim(),
        status: (el("case-status") ? el("case-status").value : "Unit Ready").trim(),
        engineer: (el("case-engineer") ? el("case-engineer").value : session.engineer).trim(),
        srUrl: (el("case-sr-url") ? el("case-sr-url").value : "").trim()
      };

      try {
        const res = await fetch(scriptUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (!json || !json.ok) throw new Error((json && json.error) || "Gagal menyimpan data ke Spreadsheet");

        caseForm.reset();
        if (caseModal) caseModal.classList.add("hidden");
        await loadAllData(spreadsheetId);
      } catch (err) {
        showCaseFeedback(`Gagal menyimpan: ${err && err.message ? err.message : err}`, true);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = `<i data-lucide="save" class="w-4 h-4"></i><span>Simpan ke Spreadsheet</span>`;
        }
        refreshIcons();
      }
    });
  }

  if (partForm) {
    partForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const session = getIpsSession();
      if (!session) {
        if (partModal) partModal.classList.add("hidden");
        if (loginModal) loginModal.classList.remove("hidden");
        return;
      }

      const scriptUrl = (typeof CONFIG !== "undefined" && CONFIG.APPS_SCRIPT_URL ? CONFIG.APPS_SCRIPT_URL : "").trim();
      if (!scriptUrl.startsWith("https://script.google.com/") || !scriptUrl.endsWith("/exec")) {
        showPartFeedback("URL Apps Script belum terpasang di config.js.", true);
        return;
      }

      const submitBtn = el("btn-submit-part");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<span>Menyimpan...</span>`;
      }
      if (partFeedback) partFeedback.classList.add("hidden");

      const payload = {
        action: "addPart",
        pin: session.pin,
        sheetId: spreadsheetId,
        namaPart: (el("part-nama") ? el("part-nama").value : "").trim(),
        partNumber: (el("part-number") ? el("part-number").value : "").trim(),
        status: (el("part-status") ? el("part-status").value : "Pending").trim(),
        keterangan: (el("part-keterangan") ? el("part-keterangan").value : "").trim(),
        tanggalPasang: formatDisplayDate(el("part-tgl-pasang") ? el("part-tgl-pasang").value : "")
      };

      try {
        const res = await fetch(scriptUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (!json || !json.ok) throw new Error((json && json.error) || "Gagal menyimpan part ke Spreadsheet");

        partForm.reset();
        if (partModal) partModal.classList.add("hidden");
        await loadAllData(spreadsheetId);
        activateTab("part");
      } catch (err) {
        showPartFeedback(`Gagal menyimpan: ${err && err.message ? err.message : err}`, true);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = `<i data-lucide="save" class="w-4 h-4"></i><span>Simpan ke Tab Part</span>`;
        }
        refreshIcons();
      }
    });
  }

  function showCaseFeedback(msg, isError) {
    if (!caseFeedback) return;
    caseFeedback.textContent = msg;
    caseFeedback.className = isError
      ? "text-xs rounded-lg px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200"
      : "text-xs rounded-lg px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200";
    caseFeedback.classList.remove("hidden");
  }

  function showPartFeedback(msg, isError) {
    if (!partFeedback) return;
    partFeedback.textContent = msg;
    partFeedback.className = isError
      ? "text-xs rounded-lg px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200"
      : "text-xs rounded-lg px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200";
    partFeedback.classList.remove("hidden");
  }

  function getTypeBadgeClass(type) {
    const t = String(type || "").toLowerCase();
    if (t.includes("instal")) return "bg-sky-50 text-sky-700 border-sky-200";
    if (t.includes("pemeliharaan")) return "bg-blue-50 text-blue-700 border-blue-200";
    if (t.includes("perbaikan")) return "bg-amber-50 text-amber-700 border-amber-200";
    if (t.includes("pengecekan")) return "bg-indigo-50 text-indigo-700 border-indigo-200";
    if (t.includes("kalibrasi") || t.includes("ukes") || t.includes("kesesuaian")) {
      return "bg-teal-50 text-teal-700 border-teal-200";
    }
    return "bg-slate-100 text-slate-700 border-slate-200";
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text || "";
    return div.innerHTML;
  }

  function showWarningBanner(msg) {
    const container = el("app-content");
    if (!container) return;
    const banner = document.createElement("div");
    banner.className = "bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl p-3.5";
    banner.textContent = msg;
    container.prepend(banner);
  }

  function showError(msg) {
    if (el("loading-state")) el("loading-state").classList.add("hidden");
    if (el("error-state")) el("error-state").classList.remove("hidden");
    setText("error-message", msg);
    refreshIcons();
  }
});