(() => {
  const DIMENSIONS = [
    { key: "autor", fallback: "Não informado" },
    { key: "municipio", fallback: "Não informado / Estadual" },
    { key: "secretaria_provavel", fallback: "Não informada" },
    { key: "data_publicacao", fallback: "Não informada" }
  ];

  const PERIODS = [
    { key: "7d", title: "Últimos 7 dias", days: 7 },
    { key: "30d", title: "Últimos 30 dias", days: 30 },
    { key: "all", title: "Todas as indicações", days: null }
  ];

  function createInitialPeriodState() {
    const obj = {};
    for (const p of PERIODS) {
      obj[p.key] = {
        sorts: Object.fromEntries(DIMENSIONS.map((d) => [d.key, "count"])),
        queries: Object.fromEntries(DIMENSIONS.map((d) => [d.key, ""]))
      };
    }
    return obj;
  }

  const state = {
    rows: Array.isArray(window.INITIAL_DATA) ? window.INITIAL_DATA : [],
    periods: createInitialPeriodState()
  };

  const intFmt = new Intl.NumberFormat("pt-BR");
  const currencyFmt = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function normalizeText(str) {
    return String(str)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  // Parse YYYY-MM-DD (or ISO prefix) into a local Date at midnight, or null
  function parseIsoDate(dateStr) {
    if (!dateStr) return null;
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    const dt = new Date(y, m - 1, d);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  function formatIsoDate(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getTodayMidnight() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function getPeriodWindow(period, today) {
    if (period.days === null) {
      return { rows: state.rows, rangeLabel: "Todo o histórico" };
    }
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - period.days);
    const filtered = state.rows.filter((row) => {
      const dt = parseIsoDate(row.data_publicacao);
      return dt !== null && dt >= start && dt <= today;
    });
    return {
      rows: filtered,
      rangeLabel: `${formatIsoDate(start)} até ${formatIsoDate(today)}`
    };
  }

  function parsePedeRecursos(rawVal) {
    if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== "") {
      const norm = String(rawVal).trim().toLowerCase();
      if (["true", "1", "sim", "yes", "s", "verdadeiro"].includes(norm)) return true;
      if (["false", "0", "nao", "não", "no", "n", "falso"].includes(norm)) return false;
    }
    return null;
  }

  function aggregateBy(rows, field, fallbackLabel) {
    const map = new Map();
    for (const row of rows) {
      const rawKey = row[field];
      const key = rawKey && String(rawKey).trim() !== "" ? String(rawKey).trim() : fallbackLabel;
      const val = Number(row.valor) || 0;

      if (!map.has(key)) {
        map.set(key, { name: key, count: 0, totalValue: 0 });
      }
      const entry = map.get(key);
      entry.count += 1;
      entry.totalValue += val;
    }
    return Array.from(map.values());
  }

  function sortItems(items, sortBy) {
    return items.slice().sort((a, b) => {
      if (sortBy === "value") {
        if (b.totalValue !== a.totalValue) return b.totalValue - a.totalValue;
        if (b.count !== a.count) return b.count - a.count;
      } else {
        if (b.count !== a.count) return b.count - a.count;
        if (b.totalValue !== a.totalValue) return b.totalValue - a.totalValue;
      }
      return a.name.localeCompare(b.name, "pt-BR");
    });
  }

  async function loadLatestCsv() {
    const badge = document.getElementById("fileNameBadge");
    const csvFileName = badge ? badge.textContent.trim() || "indicacoes.csv" : "indicacoes.csv";

    try {
      // Cache-busting query param ensures browsers always read the latest CSV on disk
      const res = await fetch(`${encodeURIComponent(csvFileName)}?t=${Date.now()}`, {
        cache: "no-store"
      });
      if (!res.ok) return;

      const text = await res.text();
      const parsed = parseCSV(text);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.rows = parsed;
        if (badge) badge.textContent = csvFileName;
      }
    } catch {
      // Keep window.INITIAL_DATA when opened via file:// or offline
    }
  }

  function mountPeriodBlocks() {
    const container = document.getElementById("periodsContainer");
    const template = document.getElementById("periodBlockTemplate");
    container.innerHTML = "";

    for (const period of PERIODS) {
      const clone = template.content.cloneNode(true);
      const section = clone.querySelector(".period-block");
      section.dataset.periodKey = period.key;
      section.querySelector(".period-title").textContent = period.title;

      section.querySelectorAll(".panel").forEach((panel) => {
        const dim = panel.dataset.dimension;
        const pState = state.periods[period.key];

        panel.querySelector(".search-input").addEventListener("input", (e) => {
          pState.queries[dim] = e.target.value;
          renderPeriod(period);
        });

        panel.querySelectorAll(".sort-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            panel.querySelectorAll(".sort-btn").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            pState.sorts[dim] = btn.dataset.sort;
            renderPeriod(period);
          });
        });
      });

      container.appendChild(clone);
    }
  }

  function renderDimensionPanel(panel, items, sortBy, query) {
    const normQuery = normalizeText(query);
    const filtered = normQuery
      ? items.filter((item) => normalizeText(item.name).includes(normQuery))
      : items;
    const sorted = sortItems(filtered, sortBy);

    panel.querySelector(".count-pill").textContent =
      `${intFmt.format(sorted.length)} de ${intFmt.format(items.length)}`;

    const tbody = panel.querySelector("tbody");
    if (sorted.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-state">Nenhum resultado encontrado.</td></tr>`;
      return;
    }

    const maxMetric = Math.max(
      ...sorted.map((item) => (sortBy === "value" ? item.totalValue : item.count)),
      1
    );

    tbody.innerHTML = sorted
      .map((item, idx) => {
        const metricVal = sortBy === "value" ? item.totalValue : item.count;
        const pct = maxMetric > 0 ? Math.round((metricVal / maxMetric) * 100) : 0;
        const valClass = item.totalValue === 0 ? "col-val zero" : "col-val";

        return `
          <tr>
            <td class="col-rank">${idx + 1}</td>
            <td class="col-name">
              ${escapeHtml(item.name)}
              <div class="bar-track" aria-hidden="true">
                <div class="bar-fill" style="width: ${pct}%"></div>
              </div>
            </td>
            <td class="col-num">${intFmt.format(item.count)}</td>
            <td class="${valClass}">${currencyFmt.format(item.totalValue)}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderPeriod(period) {
    const section = document.querySelector(`.period-block[data-period-key="${period.key}"]`);
    if (!section) return;

    const today = getTodayMidnight();
    const { rows, rangeLabel } = getPeriodWindow(period, today);
    const pState = state.periods[period.key];

    const grouped = Object.fromEntries(
      DIMENSIONS.map((d) => [d.key, aggregateBy(rows, d.key, d.fallback)])
    );

    const totalValue = rows.reduce((acc, r) => acc + (Number(r.valor) || 0), 0);
    const withResourcesCount = rows.filter((r) => Boolean(r.pede_recursos)).length;
    const withoutResourcesCount = rows.length - withResourcesCount;

    section.querySelector(".period-range").textContent = rangeLabel;
    section.querySelector(".kpi-entries").textContent = intFmt.format(rows.length);
    section.querySelector(".kpi-resources-yes").textContent = intFmt.format(withResourcesCount);
    section.querySelector(".kpi-resources-no").textContent = intFmt.format(withoutResourcesCount);
    section.querySelector(".kpi-value-total").textContent = currencyFmt.format(totalValue);
    section.querySelector(".kpi-autors").textContent = intFmt.format(grouped.autor.length);
    section.querySelector(".kpi-municipios").textContent = intFmt.format(grouped.municipio.length);

    section.querySelectorAll(".panel").forEach((panel) => {
      const dim = panel.dataset.dimension;
      renderDimensionPanel(panel, grouped[dim], pState.sorts[dim], pState.queries[dim]);
    });
  }

  function renderAll() {
    for (const period of PERIODS) {
      renderPeriod(period);
    }
  }

  function parseCSV(text) {
    const rows = [];
    let current = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (char === '"' && next === '"') {
          field += '"';
          i++;
        } else if (char === '"') {
          inQuotes = false;
        } else {
          field += char;
        }
      } else {
        if (char === '"') {
          inQuotes = true;
        } else if (char === ",") {
          current.push(field);
          field = "";
        } else if (char === "\r" && next === "\n") {
          current.push(field);
          rows.push(current);
          current = [];
          field = "";
          i++;
        } else if (char === "\n" || char === "\r") {
          current.push(field);
          rows.push(current);
          current = [];
          field = "";
        } else {
          field += char;
        }
      }
    }

    if (field.length > 0 || current.length > 0) {
      current.push(field);
      rows.push(current);
    }

    if (rows.length < 2) return [];

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const idx = {
      autor: headers.indexOf("autor"),
      municipio: headers.indexOf("municipio"),
      secretaria: headers.indexOf("secretaria_provavel"),
      data: headers.indexOf("data_publicacao"),
      valor: headers.indexOf("valor"),
      pedeRecursos: headers.indexOf("pede_recursos")
    };

    if (idx.autor === -1 || idx.municipio === -1) {
      alert('O CSV precisa conter pelo menos as colunas "autor" e "municipio".');
      return null;
    }

    const parsed = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (r.length === 1 && r[0].trim() === "") continue;

      let numVal = 0;
      if (idx.valor !== -1 && r[idx.valor] !== undefined) {
        const rawVal = String(r[idx.valor]).trim();
        if (rawVal.includes(",") && rawVal.includes(".")) {
          numVal = parseFloat(rawVal.replace(/\./g, "").replace(",", ".")) || 0;
        } else if (rawVal.includes(",")) {
          numVal = parseFloat(rawVal.replace(",", ".")) || 0;
        } else {
          numVal = parseFloat(rawVal) || 0;
        }
      }

      const rawPedeRecursos = idx.pedeRecursos !== -1 ? r[idx.pedeRecursos] : "";

      parsed.push({
        autor: r[idx.autor] || "",
        municipio: r[idx.municipio] || "",
        secretaria_provavel: idx.secretaria !== -1 ? (r[idx.secretaria] || "") : "",
        data_publicacao: idx.data !== -1 ? (r[idx.data] || "") : "",
        valor: numVal,
        pede_recursos: parsePedeRecursos(rawPedeRecursos)
      });
    }

    return parsed;
  }

  document.getElementById("csvFileInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const parsed = parseCSV(evt.target.result);
      if (parsed) {
        state.rows = parsed;
        document.getElementById("fileNameBadge").textContent = file.name;
        renderAll();
      }
    };
    reader.readAsText(file, "UTF-8");
  });

  const btnRunScript = document.getElementById("btnRunScript");
  const updateStatus = document.getElementById("updateStatus");

  if (btnRunScript) {
    const originalBtnText = btnRunScript.textContent;

    btnRunScript.addEventListener("click", async () => {
      btnRunScript.disabled = true;
      updateStatus.textContent = "Executando script...";

      try {
        const res = await fetch("/api/update", { method: "POST" });
        const data = await res.json();

        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Falha ao atualizar o CSV.");
        }

        state.rows = data.rows;
        if (data.fileName) {
          document.getElementById("fileNameBadge").textContent = data.fileName;
        }
        renderAll();
        updateStatus.textContent = "Atualizado!";
      } catch (err) {
        updateStatus.textContent = "Erro";
        alert(err.message);
      } finally {
        btnRunScript.disabled = false;
      }
    });
  }

  mountPeriodBlocks();
  loadLatestCsv().finally(() => {
    renderAll();
  });
})();