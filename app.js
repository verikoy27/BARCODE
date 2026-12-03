document.addEventListener("DOMContentLoaded", () => {
  lucide.createIcons();

  const SESSION_KEY = "IPS_MEDIS_SESSION_V1";
  const params = new URLSearchParams(window.location.search);
  const queryId = params.get("id");
  const querySheet = params.get("sheet");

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
  let currentMeta = null;
  let currentQrJpgDataUrl = "";
  let currentQrFilename = "QR_ALAT.jpg";
  let sortNewest = true;

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  initEngineerDatalist();
  syncIpsSessionUi();
  loadAllData(spreadsheetId);

  function getIpsSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const expectedPin = String((CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.PIN) || "");
      if (parsed && parsed.pin === expectedPin && parsed.engineer) {
        return parsed;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function initEngineerDatalist() {
    const listEl = document.getElementById("engineer-datalist");
    if (!listEl) return;
    const engineers = (CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.ENGINEERS) || [];
    listEl.innerHTML = engineers.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
  }

  function syncIpsSessionUi() {
    const session = getIpsSession();
    const sessionBar = document.getElementById("ips-session-bar");
    const authLabel = document.getElementById("ips-auth-label");

    if (session) {
      if (sessionBar) sessionBar.classList.remove("hidden");
      setText("ips-active-engineer", session.engineer);
      setText("ips-auth-label", `IPS: ${session.engineer}`);
    } else {
      if (sessionBar) sessionBar.classList.add("hidden");
      if (authLabel) authLabel.textContent = "Login IPS";
    }
    lucide.createIcons();
  }

  async function loadAllData(sheetId) {
    try {
      let data = null;
      const scriptUrl = (CONFIG.APPS_SCRIPT_URL || "").trim();
      const isValidScriptUrl =
        scriptUrl.startsWith("https://script.google.com/") && scriptUrl.endsWith("/exec");

      if (isValidScriptUrl) {
        try {
          const res = await fetch(`${scriptUrl}?sheetId=${encodeURIComponent(sheetId)}`);
          const json = await res.json();
          if (json.error) throw new Error(json.error);
          data = json;
        } catch (scriptErr) {
          console.warn("Apps Script gagal diakses, beralih ke gviz:", scriptErr);
          data = await fetchViaGviz(sheetId);
          showWarningBanner(
            `Koneksi ke Apps Script gagal (${scriptErr.message}). Pastikan Deploy Web App diset "Who has access: Anyone" dan gunakan URL /exec agar tombol VIEW dan Input Case aktif.`
          );
        }
      } else {
        data = await fetchViaGviz(sheetId);
      }

      currentMeta = data.meta;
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
        `Tidak dapat membaca Spreadsheet. Pastikan akses Spreadsheet diset "Anyone with the link (Viewer)" atau periksa APPS_SCRIPT_URL di config.js. Detail: ${err.message}`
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
      return parsed.table.rows.map((r) =>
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
    setText("header-rs", meta.rs);
    setText("header-unit", meta.unit);
    setText("alat-nama", meta.namaAlat);
    setText("alat-merk", meta.merk);
    setText("alat-model", meta.model);
    setText("alat-sysid", meta.systemId);
    document.title = `${meta.systemId} - ${meta.namaAlat}`;

    const badgeRuangan = document.getElementById("badge-ruangan");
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
    const boxTube = document.getElementById("box-tube");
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
    const box = document.getElementById(boxId);
    if (!box) return;
    if (value && String(value).trim() !== "") {
      box.classList.remove("hidden");
      setText(textId, value);
    } else {
      box.classList.add("hidden");
    }
  }

  function toggleLink(btnId, url) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    if (url && String(url).trim() !== "") {
      btn.href = url;
      btn.classList.remove("hidden");
    } else {
      btn.classList.add("hidden");
    }
  }

  function toggleDocBox(boxId, textId, textVal, btnId, url) {
    const box = document.getElementById(boxId);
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
    const keyword = document.getElementById("search-input").value.toLowerCase();
    const typeFilter = document.getElementById("filter-type").value;

    setText("count-log", allLogs.length);

    let filtered = allLogs.filter((item) => {
      const t = item.type.toLowerCase();
      let matchType = typeFilter === "ALL";
      if (!matchType) {
        if (typeFilter === "Install") matchType = t.includes("instal");
        else if (typeFilter === "Kalibrasi") matchType = t.includes("kalibrasi") || t.includes("ukes") || t.includes("kesesuaian");
        else matchType = t.includes(typeFilter.toLowerCase());
      }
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
        const sLower = item.status.toLowerCase();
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
              <div class="sm:col-span-4 bg-slate-50/90 p-3 rounded-lg border border-slate-100">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Report Problem / Kegiatan</span>
                <p class="font-semibold text-slate-900 whitespace-pre-line">${escapeHtml(item.problem)}</p>
              </div>
              <div class="sm:col-span-8 bg-blue-50/30 p-3 rounded-lg border border-blue-100/70">
                <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">Solution / Tindakan</span>
                <p class="text-slate-700 whitespace-pre-line leading-relaxed">${escapeHtml(item.solution)}</p>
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

    const qrSource = document.getElementById("qrcode-source");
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
      const previewImg = document.getElementById("qr-jpg-preview");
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
    const H = 1200;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);

    const headerH = 145;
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

    const qrSize = 540;
    const qrX = (W - qrSize) / 2;
    const qrY = 205;

    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#CBD5E1";
    ctx.lineWidth = 3;
    ctx.fillRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);
    ctx.strokeRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);

    ctx.drawImage(qrSourceDrawable, qrX, qrY, qrSize, qrSize);

    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(80, 795);
    ctx.lineTo(W - 80, 795);
    ctx.stroke();

    const deviceTitle = `${meta.namaAlat || "-"} (${[meta.merk, meta.model].filter(Boolean).join(" ")})`.trim();
    ctx.fillStyle = "#0F172A";
    ctx.font = "bold 32px Arial, sans-serif";
    const titleLines = wrapCanvasText(ctx, deviceTitle, W - 120, 2);
    let textY = 852;
    titleLines.forEach((line) => {
      ctx.fillText(line, W / 2, textY);
      textY += 42;
    });

    const idText = `ID / SN: ${meta.systemId || "-"}`;
    ctx.fillStyle = "#1D4ED8";
    ctx.font = "bold 30px 'Courier New', monospace";
    ctx.fillText(idText, W / 2, Math.max(textY + 24, 965));

    ctx.fillStyle = "#64748B";
    ctx.font = "600 19px Arial, sans-serif";
    ctx.fillText("Scan QR untuk melihat riwayat servis & SOP alat", W / 2, 1135);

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
  document.getElementById("search-input").addEventListener("input", renderLogs);
  document.getElementById("filter-type").addEventListener("change", renderLogs);
  document.getElementById("btn-sort").addEventListener("click", () => {
    sortNewest = !sortNewest;
    setText("sort-label", sortNewest ? "Terbaru" : "Terlama");
    renderLogs();
  });

  const tabLog = document.getElementById("tab-log");
  const tabSop = document.getElementById("tab-sop");
  const panelLog = document.getElementById("panel-log");
  const panelSop = document.getElementById("panel-sop");

  tabLog.addEventListener("click", () => {
    tabLog.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition bg-blue-700 text-white shadow-sm";
    tabSop.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition text-slate-600 hover:bg-slate-50";
    panelLog.classList.remove("hidden");
    panelSop.classList.add("hidden");
  });

  tabSop.addEventListener("click", () => {
    tabSop.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition bg-blue-700 text-white shadow-sm";
    tabLog.className = "flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition text-slate-600 hover:bg-slate-50";
    panelSop.classList.remove("hidden");
    panelLog.classList.add("hidden");
  });

  // Event Modal QR & Download JPG
  document.getElementById("btn-open-qr").addEventListener("click", () => {
    document.getElementById("qr-modal").classList.remove("hidden");
    lucide.createIcons();
  });
  document.getElementById("btn-close-qr").addEventListener("click", () => {
    document.getElementById("qr-modal").classList.add("hidden");
  });
  document.getElementById("btn-download-qr-jpg").addEventListener("click", downloadQrJpg);
  document.getElementById("btn-print-qr").addEventListener("click", () => {
    window.print();
  });

  // Event Login IPS
  const loginModal = document.getElementById("login-modal");
  const loginForm = document.getElementById("login-form");
  const loginError = document.getElementById("login-error");

  document.getElementById("btn-ips-auth").addEventListener("click", () => {
    const existing = getIpsSession();
    if (existing) {
      openCaseModal();
      return;
    }
    loginError.classList.add("hidden");
    document.getElementById("login-pin-input").value = "";
    loginModal.classList.remove("hidden");
    lucide.createIcons();
  });

  document.getElementById("btn-close-login").addEventListener("click", () => {
    loginModal.classList.add("hidden");
  });

  loginForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const engineer = document.getElementById("login-engineer-input").value.trim().toUpperCase();
    const pin = document.getElementById("login-pin-input").value.trim();
    const expectedPin = String((CONFIG.IPS_AUTH && CONFIG.IPS_AUTH.PIN) || "");

    if (!expectedPin || pin !== expectedPin) {
      loginError.classList.remove("hidden");
      return;
    }

    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ engineer, pin }));
    loginError.classList.add("hidden");
    loginModal.classList.add("hidden");
    syncIpsSessionUi();
    openCaseModal();
  });

  document.getElementById("btn-logout-ips").addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    syncIpsSessionUi();
  });

  // Event Input Case Baru
  const caseModal = document.getElementById("case-modal");
  const caseForm = document.getElementById("case-form");
  const caseFeedback = document.getElementById("case-feedback");

  document.getElementById("btn-open-case").addEventListener("click", openCaseModal);
  document.getElementById("btn-close-case").addEventListener("click", () => caseModal.classList.add("hidden"));
  document.getElementById("btn-cancel-case").addEventListener("click", () => caseModal.classList.add("hidden"));

  function openCaseModal() {
    const session = getIpsSession();
    if (!session) {
      loginModal.classList.remove("hidden");
      return;
    }

    caseFeedback.classList.add("hidden");
    const todayIso = new Date().toISOString().slice(0, 10);
    document.getElementById("case-date").value = todayIso;
    document.getElementById("case-engineer").value = session.engineer;
    setText(
      "case-alat-info",
      currentMeta
        ? `${currentMeta.namaAlat} (${currentMeta.merk} ${currentMeta.model}) • ${currentMeta.systemId}`
        : spreadsheetId
    );

    caseModal.classList.remove("hidden");
    lucide.createIcons();
  }

  function formatDisplayDate(isoDateStr) {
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

  caseForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const session = getIpsSession();
    if (!session) {
      caseModal.classList.add("hidden");
      loginModal.classList.remove("hidden");
      return;
    }

    const scriptUrl = (CONFIG.APPS_SCRIPT_URL || "").trim();
    if (!scriptUrl.startsWith("https://script.google.com/") || !scriptUrl.endsWith("/exec")) {
      showCaseFeedback("URL Apps Script belum terpasang di config.js.", true);
      return;
    }

    const submitBtn = document.getElementById("btn-submit-case");
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span>Menyimpan...</span>`;
    caseFeedback.classList.add("hidden");

    const payload = {
      action: "addCase",
      pin: session.pin,
      sheetId: spreadsheetId,
      date: formatDisplayDate(document.getElementById("case-date").value),
      type: document.getElementById("case-type").value.trim(),
      problem: document.getElementById("case-problem").value.trim(),
      solution: document.getElementById("case-solution").value.trim(),
      status: document.getElementById("case-status").value.trim(),
      engineer: document.getElementById("case-engineer").value.trim(),
      srUrl: document.getElementById("case-sr-url").value.trim()
    };

    try {
      const res = await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Gagal menyimpan data ke Spreadsheet");

      caseForm.reset();
      caseModal.classList.add("hidden");
      await loadAllData(spreadsheetId);
    } catch (err) {
      showCaseFeedback(`Gagal menyimpan: ${err.message}`, true);
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i data-lucide="save" class="w-4 h-4"></i><span>Simpan ke Spreadsheet</span>`;
      lucide.createIcons();
    }
  });

  function showCaseFeedback(msg, isError) {
    caseFeedback.textContent = msg;
    caseFeedback.className = isError
      ? "text-xs rounded-lg px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200"
      : "text-xs rounded-lg px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200";
    caseFeedback.classList.remove("hidden");
  }

  function getTypeBadgeClass(type) {
    const t = type.toLowerCase();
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
    const container = document.getElementById("app-content");
    if (!container) return;
    const banner = document.createElement("div");
    banner.className = "bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl p-3.5";
    banner.textContent = msg;
    container.prepend(banner);
  }

  function showError(msg) {
    document.getElementById("loading-state").classList.add("hidden");
    document.getElementById("error-state").classList.remove("hidden");
    setText("error-message", msg);
    lucide.createIcons();
  }
});