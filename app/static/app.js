/* AI听记 前端（原生 JS，不用打包）。接口一律用相对路径 api/xxx。
   飞书内置浏览器会拦截 alert/confirm/prompt，一律用这里的 toast / ask。 */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const app = $("#app");

  // 本地试用：地址加 ?as=board / ?as=lead 可以模拟董事局 / 部门负责人（服务器上无效）
  const asParam = new URLSearchParams(location.search).get("as");
  if (asParam) document.cookie = "tj_as=" + asParam + "; path=/";

  const S = { me: null, tree: null, view: "kb", sel: { folder: "", month: "", pending: false }, page: 1, list: null,
              q: "", terms: [], cur: null, doc: null, tab: "summary", adminTab: "import", checked: new Set() };

  // ------------------------------------------------------------ 工具
  async function api(path, opts = {}) {
    const o = { headers: {}, ...opts };
    if (o.json !== undefined) { o.body = JSON.stringify(o.json); o.headers["Content-Type"] = "application/json"; delete o.json; }
    const r = await fetch(path, o);
    let data = null;
    try { data = await r.json(); } catch { /* 非 JSON */ }
    if (!r.ok) throw new Error((data && data.error) || ([502, 503, 504].includes(r.status) ? "服务暂时没响应（可能正在更新），请稍等半分钟再试" : `请求失败（${r.status}）`));
    return data;
  }
  function toast(msg, err) {
    const d = document.createElement("div");
    d.textContent = msg; if (err) d.className = "err";
    $("#toast").appendChild(d); setTimeout(() => d.remove(), err ? 5000 : 2600);
  }
  function ask(title, text, okText = "确定") {
    return new Promise((res) => {
      const m = $("#modal");
      m.innerHTML = `<div class="box"><h3>${esc(title)}</h3><div class="muted">${esc(text)}</div>
        <div class="acts"><button class="btn" data-a="0">取消</button><button class="btn primary" data-a="1">${esc(okText)}</button></div></div>`;
      m.hidden = false;
      m.onclick = (e) => { const a = e.target.dataset.a; if (a !== undefined || e.target === m) { m.hidden = true; res(a === "1"); } };
    });
  }
  const GLYPH = '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2" y="7" width="2" height="4" rx="1" fill="#d1d1d6"/><rect x="6" y="4" width="2" height="10" rx="1" fill="#c7c7cc"/><rect x="10" y="2" width="2" height="14" rx="1" fill="#b8b8bc"/><rect x="14" y="6" width="2" height="6" rx="1" fill="#d1d1d6"/></svg>';
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtMonth = (ym) => { if (!ym || ym === "unknown") return "日期不详"; const [y, m] = ym.split("-"); return `${y}年${+m}月`; };
  const fmtDur = (n) => !n ? "" : n >= 60 ? `${Math.floor(n / 60)}小时${n % 60 ? (n % 60) + "分" : ""}` : `${n}分钟`;
  const fmtTime = (t) => (t || "").replace(/^(\d{4})-/, (m, y) => (y === String(new Date().getFullYear()) ? "" : y + "-"));
  function mark(html) {
    if (!S.terms.length) return html;
    // 只替换标签外的文字
    const re = new RegExp("(" + S.terms.map((t) => esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g");
    return html.replace(/(^|>)([^<]+)/g, (m, a, b) => a + b.replace(re, "<mark>$1</mark>"));
  }

  // 简单 Markdown（钉钉摘要用到的：标题、列表、引用、表格、加粗、分隔线）
  function md(src) {
    const lines = String(src || "").replace(/\r/g, "").split("\n");
    const out = []; let list = null; let i = 0;
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<i>$2</i>").replace(/`([^`]+)`/g, "<code>$1</code>");
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
    while (i < lines.length) {
      const l = lines[i];
      if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        closeList();
        const row = (x) => x.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
        let h = `<table><tr>${row(l).map((c) => `<th>${c}</th>`).join("")}</tr>`; i += 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { h += `<tr>${row(lines[i]).map((c) => `<td>${c}</td>`).join("")}</tr>`; i++; }
        out.push(h + "</table>"); continue;
      }
      let m;
      if ((m = l.match(/^(#{1,6})\s+(.*)/))) { closeList(); const n = Math.min(4, m[1].length + 1); out.push(`<h${n}>${inline(m[2])}</h${n}>`); }
      else if ((m = l.match(/^\s*[-*+]\s+(.*)/))) { if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); }
      else if ((m = l.match(/^\s*(\d+)[.、)]\s+(.*)/))) { if (list !== "ol") { closeList(); out.push(`<ol start="${m[1]}">`); list = "ol"; } out.push(`<li>${inline(m[2])}</li>`); }
      else if ((m = l.match(/^\s*>\s?(.*)/))) { closeList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
      else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { closeList(); out.push("<hr>"); }
      else if (!l.trim()) { closeList(); }
      else { closeList(); out.push(`<p>${inline(l)}</p>`); }
      i++;
    }
    closeList();
    return out.join("\n");
  }
  function transcriptHtml(t) {
    return String(t || "").split("\n").filter((x) => x.trim()).map((l) => {
      const m = l.match(/^\[([^\]]{1,20})\]\s*(.*)/);
      return m ? `<p><span class="sp">${esc(m[1])}</span>${esc(m[2])}</p>` : `<p>${esc(l)}</p>`;
    }).join("");
  }
  const plain = (t) => String(t || "").replace(/\*\*|__|`/g, "").replace(/^\s*(#{1,6}|>|[-*+]|\d+[.、)])\s+/gm, "").replace(/\s*\n\s*/g, " ").trim();
  const folderTag = (f) => `<span class="tag ${f === "研发市场销售" ? "biz" : ""}">${esc(f)}</span>`;

  // ------------------------------------------------------------ 左侧栏：数据状态 + 最近看过（只存在自己的浏览器里）
  async function sideStatus() {
    const el = $("#sfStatus"); if (!el) return;
    let d; try { d = await api("api/status"); } catch (e) { el.hidden = true; return; }
    const ago = (n) => n == null ? "—" : n === 0 ? "今天" : n === 1 ? "昨天" : `${n} 天前`;
    el.innerHTML = `<div class="sf-h">数据情况</div>
      <div class="sf-row"><span>最新会议</span><b>${d.latest ? esc(d.latest.slice(5).replace("-", "/")) : "—"}</b></div>
      <div class="sf-row"><span>最近导入</span><b class="${d.stale ? "warn" : ""}">${ago(d.days_since_import)}</b></div>
      ${d.pending ? `<div class="sf-row click" id="sfPend"><span>待确认</span><b class="warn">${d.pending} 场</b></div>` : ""}`;
    const p = $("#sfPend"); if (p) p.onclick = () => { S.sel = { folder: "", month: "", pending: true }; go("kb"); };
  }
  const RECENT_KEY = "tj.recent";
  const getRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch (e) { return []; } };
  function addRecent(m) {
    if (!m || !m.id) return;
    const list = [{ id: m.id, t: m.title, d: (m.start_time || "").slice(5, 10) }, ...getRecent().filter((x) => x.id !== m.id)].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) { /* 忽略 */ }
    drawRecent();
  }
  function drawRecent() {
    const el = $("#sfRecent"); if (!el) return;
    const list = getRecent();
    el.hidden = !list.length;
    el.innerHTML = `<div class="sf-h">最近看过</div>` + list.map((x) => `<div class="sf-rc" data-m="${x.id}" title="${esc(x.t)}"><span>${esc((x.d || "").replace("-", "/"))}</span>${esc((x.t || "").replace(/^\d{1,2}[-./]\d{1,2}\s*/, ""))}</div>`).join("");
    $$(".sf-rc", el).forEach((r) => r.onclick = () => openMeetingModal(+r.dataset.m));
  }

  // ------------------------------------------------------------ 启动
  async function boot() {
    try { S.me = await api("api/me"); }
    catch (e) { app.innerHTML = `<div class="empty-state"><div><div class="big">${GLYPH}</div>${esc(e.message)}</div></div>`; return; }
    $("#me").innerHTML = `<div class="av">${esc((S.me.name || "?").slice(0, 1))}</div><div style="min-width:0"><div>${esc(S.me.name)}</div><div class="role">${esc(S.me.role_label)}</div></div>`;
    $("#navAdmin").hidden = $("#navAdminH").hidden = !S.me.is_admin;
    sideStatus(); drawRecent();
    if (S.me.role === "none") { app.innerHTML = `<div class="empty-state"><div><div class="big">${GLYPH}</div>你没有查看听记的权限，请联系管理员</div></div>`; return; }
    $$(".nav button").forEach((b) => b.onclick = () => go(b.dataset.view));
    $("#searchForm").onsubmit = (e) => { e.preventDefault(); doSearch($("#searchInput").value); };
    go("ask");
  }
  function go(view) {
    S.view = view;
    $$(".nav button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
    if (view === "admin") renderAdmin(); else if (view === "ask") renderAsk(); else if (view === "reports") renderReports(); else if (view === "insight") renderInsight(); else renderKb();
  }

  // ------------------------------------------------------------ 会议档案三栏可拖动调宽（2026-12-17 用户要求，右边会议内容太窄）
  // 宽度记在自己的浏览器里（tj.kbw），双击分隔线恢复默认
  const KBW_DEF = { tree: 250, list: 380 }, KBW_MIN = { tree: 160, list: 240 }, KBW_MAX = { tree: 420, list: 720 };
  const kbw = (() => { try { return { ...KBW_DEF, ...JSON.parse(localStorage.getItem("tj.kbw") || "{}") }; } catch (e) { return { ...KBW_DEF }; } })();
  function kbApply() {
    const kb = $("#kb"); if (!kb) return;
    kb.style.setProperty("--kb-tree", kbw.tree + "px"); kb.style.setProperty("--kb-list", kbw.list + "px");
    const rs = $$(".kb-rs", kb);
    if (rs[0]) rs[0].style.left = (kbw.tree - 3) + "px";
    if (rs[1]) rs[1].style.left = (kbw.tree + kbw.list - 3) + "px";
  }
  function kbResizers() {
    kbApply();
    $$("#kb .kb-rs").forEach((h) => {
      const key = h.dataset.rs;
      h.ondblclick = () => { kbw[key] = KBW_DEF[key]; kbApply(); try { localStorage.setItem("tj.kbw", JSON.stringify(kbw)); } catch (e) { /* 忽略 */ } };
      h.onpointerdown = (e) => {
        e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add("on"); document.body.classList.add("resizing");
        const x0 = e.clientX, w0 = kbw[key];
        const kbWidth = $("#kb").clientWidth;
        h.onpointermove = (ev) => {
          let w = Math.max(KBW_MIN[key], Math.min(KBW_MAX[key], w0 + ev.clientX - x0));
          const other = key === "tree" ? kbw.list : kbw.tree;
          w = Math.min(w, kbWidth - other - 320);   // 右边内容至少留 320px
          kbw[key] = Math.round(w); kbApply();
        };
        h.onpointerup = () => { h.onpointermove = null; h.classList.remove("on"); document.body.classList.remove("resizing"); try { localStorage.setItem("tj.kbw", JSON.stringify(kbw)); } catch (e) { /* 忽略 */ } };
      };
    });
  }

  // ------------------------------------------------------------ 会议档案（2026-11-25 前叫“知识库”）
  async function renderKb() {
    app.innerHTML = `<div class="kb" id="kb"><aside class="col tree" id="tree"></aside><section class="col list" id="list"></section><section class="col preview" id="preview"></section>
      <div class="kb-rs" data-rs="tree" title="拖动调宽窄，双击恢复"></div><div class="kb-rs" data-rs="list" title="拖动调宽窄，双击恢复"></div></div>`;
    kbResizers();
    await loadTree();
    if (S.q) await doSearch(S.q, true);
    else if (!S.sel.folder && !S.sel.pending && S.tree.folders.length) await select(S.tree.folders[0].name, "");
    else await loadList();
    renderPreview();
  }
  async function loadTree() {
    const [t, mats] = await Promise.all([api("api/tree"), api("api/materials").catch(() => ({ items: [] }))]);
    S.tree = t; S.matCount = mats.items.length;

    drawTree();
  }
  function drawTree() {
    const el = $("#tree"); if (!el) return;
    const groups = [["板块", "📁"], ["上海食品", "🏢"], ["子公司", "🏬"]];
    let h = "";
    if (S.tree.pending !== undefined) {
      h += `<div class="node pending ${S.sel.pending ? "on" : ""}" data-pending="1"><span class="ico"></span>待确认<span class="n">${S.tree.pending}</span></div>`;
    }
    if (S.matCount) h += `<div class="node mats ${S.sel.mats ? "on" : ""}" data-mats="1"><span class="ico"></span>会议材料<span class="n">${S.matCount}</span></div>`;
    for (const [g, ico] of groups) {
      const fs = S.tree.folders.filter((f) => f.group === g);
      if (!fs.length) continue;
      h += `<h4>${g === "板块" ? "业务板块" : g}</h4>`;
      for (const f of fs) {
        const open = S.sel.folder === f.name;
        h += `<div class="node ${open ? "open" : ""} ${open && !S.sel.month && !S.q ? "on" : ""}" data-folder="${esc(f.name)}"><span class="caret">▶</span>${esc(f.name)}<span class="n">${f.count}</span></div>`;
        if (open && f.months.length) {
          h += `<div class="months">` + f.months.map((m) => `<div class="node ${S.sel.month === m.ym && !S.q ? "on" : ""}" data-folder="${esc(f.name)}" data-month="${m.ym}">${fmtMonth(m.ym)}<span class="n">${m.count}</span></div>`).join("") + `</div>`;
        }
      }
    }
    if (!S.tree.folders.length) h += `<div class="muted" style="padding:10px">暂无可查看的文件夹</div>`;
    el.innerHTML = h;
    $$(".node", el).forEach((n) => n.onclick = () => {
      if (n.dataset.pending) return selectPending();
      if (n.dataset.mats) { S.matF = null; return selectMats(); }
      const f = n.dataset.folder, m = n.dataset.month || "";
      if (!m && S.sel.folder === f && !S.sel.month && !S.q) { S.sel.folder = ""; drawTree(); return; } // 再点一次收起
      select(f, m);
    });
  }
  async function select(folder, month) {
    S.sel = { folder, month, pending: false }; S.page = 1; S.q = ""; S.terms = []; $("#searchInput").value = "";
    drawTree(); await loadList();
  }
  async function selectPending() {
    S.sel = { folder: "", month: "", pending: true }; S.page = 1; S.q = ""; S.terms = []; S.checked.clear(); $("#searchInput").value = "";
    drawTree(); await loadList();
  }
  async function selectMats() {
    S.sel = { folder: "", month: "", pending: false, mats: true }; S.page = 1; S.q = ""; S.terms = []; $("#searchInput").value = "";
    drawTree(); await loadList();
  }
  async function loadList() {
    const el = $("#list"); if (!el) return;
    if (S.sel.mats) return loadMats();
    if (!S.sel.folder && !S.sel.pending) { el.innerHTML = `<div class="empty-state"><div>从左边选择一个文件夹</div></div>`; return; }
    el.innerHTML = `<div class="list-head"><div class="muted">加载中…</div></div>`;
    const p = new URLSearchParams({ page: S.page });
    if (S.sel.folder) p.set("folder", S.sel.folder);
    if (S.sel.month) p.set("month", S.sel.month);
    if (S.sel.pending) p.set("status", "pending");
    try { S.list = await api("api/meetings?" + p); } catch (e) { el.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    const title = S.sel.pending ? "待确认" : S.sel.folder + (S.sel.month ? " · " + fmtMonth(S.sel.month) : "");
    const desc = S.sel.pending ? "系统拿不准的会，先只有董事局和管理员能看。点开核对归类，确认后才会出现在对应文件夹。" : `${S.list.total} 场会议`;
    drawList(title, desc, S.list.items, S.list.total);
    if (S.sel.folder && S.page === 1) folderMats(S.sel.folder, S.sel.month);
  }
  // 文件夹里的会议列表上方：这个文件夹（和月份）的材料，包括没挂会议的
  async function folderMats(folder, month) {
    const r = await api("api/materials?" + new URLSearchParams({ folder, month })).catch(() => null);
    if (!r || !r.items.length || S.sel.folder !== folder || S.sel.month !== month || S.q) return;
    const el = $("#list"), items = $(".items", el); if (!items) return;
    const box = document.createElement("div"); box.className = "mat-hits fold-mats";
    const show = r.items.slice(0, 4);
    box.innerHTML = `<div class="mh-h"><span>这个文件夹的材料 ${r.items.length} 份</span>${r.items.length > show.length ? `<a class="lk" id="fmAll">查看全部 →</a>` : ""}</div>` +
      show.map((x) => `<div class="mh fm" data-mat="${x.id}"><img loading="lazy" src="${matImg(x.id, 1, 320)}" alt=""><div><div class="title">${esc(x.filename)}</div><div class="meta"><span>${esc(x.date || "")}</span><span>${x.pages || 0} 页</span><span>${x.meeting ? "会议：" + esc(x.meeting.title.slice(0, 18)) : "没挂会议"}</span></div></div></div>`).join("");
    items.parentNode.insertBefore(box, items);
    $$(".fm", box).forEach((it) => it.onclick = () => { S.curMat = +it.dataset.mat; $("#kb").classList.add("show-doc"); renderMaterial($("#preview"), S.curMat); });
    const all = $("#fmAll", box); if (all) all.onclick = () => { S.matF = { folder, month, q: "" }; selectMats(); };
  }
  function drawList(title, desc, items, total, isSearch) {
    const el = $("#list");
    const pending = S.sel.pending && !isSearch && S.me.is_admin;
    let h = `<div class="list-head"><div class="t">${esc(title)}${!isSearch && !S.sel.pending && total ? `<a class="btn sm export" href="${exportUrl({ folder: S.sel.folder, month: S.sel.month })}" title="每场会一个 Word，打包成 zip">导出 Word</a>` : ""}</div><div class="s">${esc(desc)}</div>`;
    if (pending && items.length) h += `<div class="tools"><button class="btn sm" id="chkAll">全选本页</button><button class="btn sm primary" id="confirmSel" disabled>确认所选（按现在的归类）</button></div>`;
    h += `</div><div class="items">`;
    if (!items.length) h += `<div class="empty-state"><div><div class="big">${GLYPH}</div>${isSearch ? "没有找到相关会议" : S.sel.pending ? "没有待确认的会议" : "这里还没有会议"}</div></div>`;
    for (const m of items) {
      const tags = (m.folders || []).map(folderTag).join("") + (m.mtype && m.mtype !== "其他" ? `<span class="tag">${esc(m.mtype)}</span>` : "")
        + (m.sensitive ? `<span class="tag bad">敏感</span>` : "") + (m.status === "pending" && !pending ? `<span class="tag warn">待确认</span>` : "");
      h += `<div class="item ${S.cur === m.id ? "on" : ""}" data-id="${m.id}">
        ${pending ? `<input type="checkbox" class="chk" data-id="${m.id}" ${S.checked.has(m.id) ? "checked" : ""}>` : ""}
        <div class="title">${mark(esc(m.title))}</div>
        <div class="meta"><span>${esc(fmtTime(m.start_time))}</span><span>${esc(m.creator || "")}</span><span>${fmtDur(m.duration)}</span>${m.entity && m.entity !== "上海食品" ? `<span>${esc(m.entity)}</span>` : ""}</div>
        ${m.snippet ? `<div class="snip">${mark(esc(m.snippet))}</div>` : ""}
        <div class="tags">${tags}</div></div>`;
    }
    h += `</div>`;
    if (!isSearch && total > S.list.page_size) {
      const pages = Math.ceil(total / S.list.page_size);
      h += `<div class="pager"><button class="btn sm" id="prev" ${S.page <= 1 ? "disabled" : ""}>上一页</button>${S.page} / ${pages}<button class="btn sm" id="next" ${S.page >= pages ? "disabled" : ""}>下一页</button></div>`;
    }
    el.innerHTML = h; el.scrollTop = 0;
    $$(".item", el).forEach((it) => it.onclick = (e) => { if (e.target.classList.contains("chk")) return; openMeeting(+it.dataset.id); });
    $$(".chk", el).forEach((c) => c.onchange = () => { c.checked ? S.checked.add(+c.dataset.id) : S.checked.delete(+c.dataset.id); syncChk(); });
    const pv = $("#prev", el), nx = $("#next", el);
    if (pv) pv.onclick = () => { S.page--; loadList(); };
    if (nx) nx.onclick = () => { S.page++; loadList(); };
    const all = $("#chkAll", el);
    if (all) all.onclick = () => { items.forEach((m) => S.checked.add(m.id)); $$(".chk", el).forEach((c) => c.checked = true); syncChk(); };
    const cs = $("#confirmSel", el);
    if (cs) cs.onclick = async () => {
      if (!(await ask("确认归类", `把选中的 ${S.checked.size} 场会按现在的归类确认？确认后，放在「研发市场销售」的会部门负责人就能看到。`, "确认"))) return;
      try { const r = await api("api/meetings/confirm", { method: "POST", json: { ids: [...S.checked] } }); toast(`已确认 ${r.updated} 场`); S.checked.clear(); await loadTree(); await loadList(); }
      catch (e) { toast(e.message, true); }
    };
    syncChk();
  }
  function exportUrl(p) { const q = new URLSearchParams(); for (const [k, v] of Object.entries(p)) if (v) q.set(k, v); return "api/export?" + q; }
  function syncChk() { const b = $("#confirmSel"); if (b) { b.disabled = !S.checked.size; b.textContent = S.checked.size ? `确认所选 ${S.checked.size} 场` : "确认所选（按现在的归类）"; } }

  async function doSearch(q, keep) {
    q = (q || "").trim();
    if (!q) { S.q = ""; S.terms = []; if (!keep) renderKb(); return; }
    if (S.view !== "kb") { S.q = q; go("kb"); return; }
    S.q = q; drawTree();
    const el = $("#list"); el.innerHTML = `<div class="list-head"><div class="muted">搜索中…</div></div>`;
    try {
      const r = await api("api/search?" + new URLSearchParams({ q }));
      S.terms = r.terms || [];
      drawList(`搜索：${q}`, r.total > r.items.length ? `找到 ${r.total} 场，显示最相关的 ${r.items.length} 场` : `找到 ${r.total} 场`, r.items, r.total, true);
      if ((r.materials || []).length) {
        const box = document.createElement("div"); box.className = "mat-hits";
        box.innerHTML = `<div class="mh-h">会议材料里也有 ${r.materials.length} 份</div>` + r.materials.map((x) => `<div class="mh" data-mat="${x.id}" data-p="${x.pages[0]}"><div class="title">${mark(esc(x.filename))}</div><div class="meta"><span>${esc(x.date || "")}</span><span>第 ${x.pages.join("、")} 页</span></div><div class="snip">${mark(esc(x.snippet))}</div></div>`).join("");
        const items = $(".items", el); items.parentNode.insertBefore(box, items);
        $$(".mh", box).forEach((it) => it.onclick = () => openMaterial(+it.dataset.mat, +it.dataset.p));
        if (!r.items.length) { const es = $(".items .empty-state", el); if (es) es.remove(); }
      }
    } catch (e) { el.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; }
  }

  // ------------------------------------------------------------ 预览
  async function openMeeting(id) {
    S.cur = id; S.tab = "summary";
    $$(".item").forEach((it) => it.classList.toggle("on", +it.dataset.id === id));
    $("#kb").classList.add("show-doc");
    $("#preview").innerHTML = `<div class="empty-state muted">加载中…</div>`;
    try { S.doc = await api("api/meetings/" + id); } catch (e) { $("#preview").innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    addRecent(S.doc);
    S.docMats = (await api(`api/meetings/${id}/materials`).catch(() => ({ items: [] }))).items;
    renderPreview();
  }
  function renderPreview() {
    const el = $("#preview"); if (!el) return;
    const m = S.doc;
    if (!m || m.id !== S.cur) { el.innerHTML = `<div class="empty-state"><div><div class="big">${GLYPH}</div>选择一场会议查看摘要和原文</div></div>`; return; }
    const todos = (m.todos || "").split(/[;；\n]/).map((x) => x.trim()).filter(Boolean);
    let h = `<div class="doc"><button class="btn sm back" id="back">← 返回列表</button>
      <div class="doc-acts"><a class="btn sm" href="${exportUrl({ ids: m.id })}">导出 Word</a></div><h1 class="dt">${mark(esc(m.title))}</h1>
      <div class="facts"><span><b>时间</b>${esc(m.start_time || "日期不详")}</span>${m.creator ? `<span><b>创建人</b>${esc(m.creator)}</span>` : ""}${m.org === "历史文件夹" ? `<span><b>来源</b>历史文件夹</span>` : ""}${m.duration ? `<span><b>时长</b>${fmtDur(m.duration)}</span>` : ""}<span><b>主体</b>${esc(m.entity || "—")}</span></div>
      <div class="tags" style="margin-top:8px">${(m.folders || []).map(folderTag).join("")}${m.mtype && m.mtype !== "其他" ? `<span class="tag">${esc(m.mtype)}</span>` : ""}${m.sensitive ? `<span class="tag bad">敏感</span>` : ""}${m.status === "pending" ? `<span class="tag warn">待确认</span>` : ""}${m.keywords ? m.keywords.split(/[,，、]/).slice(0, 8).map((k) => `<span class="tag ok">${esc(k.trim())}</span>`).join("") : ""}</div>`;
    if (S.me.is_admin) h += classifyBox(m);
    if (m.transcript_hidden && S.tab === "transcript") S.tab = "summary";
    h += `<div class="tabs"><button data-t="summary" class="${S.tab === "summary" ? "on" : ""}">摘要</button>${m.transcript_hidden ? "" : `<button data-t="transcript" class="${S.tab === "transcript" ? "on" : ""}">原文</button>`}<button data-t="todos" class="${S.tab === "todos" ? "on" : ""}">待办${todos.length ? ` (${todos.length})` : ""}</button>${(S.docMats || []).length ? `<button data-t="mats" class="${S.tab === "mats" ? "on" : ""}">材料 (${S.docMats.length})</button>` : ""}</div>`;
    if (S.tab === "summary") h += m.summary ? `<div class="md">${mark(md(m.summary))}</div>` : `<div class="muted">这场会没有 AI 摘要，可以看原文。</div>`;
    if (S.tab === "transcript") {
      if (m.truncated) h += `<div class="notice warn">${m.org === "历史文件夹" ? "这份原文在以前整理的 Word 里就只保存了一部分，后半段缺失。" : "原文太长，钉钉导出的 Excel 只保存了前 32,767 个字，后半段缺失。"}</div>`;
      h += m.transcript ? `<div class="transcript">${mark(transcriptHtml(m.transcript))}</div>` : `<div class="muted">没有转写原文。</div>`;
    }
    if (S.tab === "mats") h += matCards(S.docMats || []);
    if (S.tab === "todos") h += todos.length ? `<ol class="todos md">${todos.map((t) => `<li>${mark(esc(t))}</li>`).join("")}</ol>` : `<div class="muted">没有待办事项。</div>`;
    h += `</div>`;
    el.innerHTML = h; el.scrollTop = 0;
    $$(".tabs button", el).forEach((b) => b.onclick = () => { S.tab = b.dataset.t; renderPreview(); });
    $$("[data-mat]", el).forEach((c) => c.onclick = () => openMaterial(+c.dataset.mat));
    $("#back", el).onclick = () => $("#kb").classList.remove("show-doc");
    if (S.me.is_admin) bindClassify(m);
  }
  function classifyBox(m) {
    const all = ["研发市场销售", "人事", "财务", "IT", "董秘办", "每日博士", "大健康", "均瑶云商", "均瑶润盈", "衢州食品", "均瑶宜昌", "泛缘"];
    const by = { rule: "规则", llm: "大模型", manual: "人工" }[m.classified_by] || "";
    return `<div class="classify"><div class="h">归类${m.status === "pending" ? `<span class="tag warn">待确认</span>` : ""}<span class="muted" style="font-weight:400;font-size:12.5px">只有管理员能看到这块</span></div>
      <div class="reason">${by ? by + "判断" : ""}${m.confidence != null ? `（把握 ${Math.round(m.confidence * 100)}%）` : ""}：${esc(m.reason || "—")}</div>
      <div class="checks">${all.map((f) => `<label><input type="checkbox" name="cf" value="${f}" ${(m.folders || []).includes(f) ? "checked" : ""}>${f}</label>`).join("")}</div>
      <div class="checks"><label><input type="checkbox" id="cfSens" ${m.sensitive ? "checked" : ""}>敏感（面试、私人内容等，不会出现在研发市场销售）</label></div>
      <button class="btn sm primary" id="cfSave">${m.status === "pending" ? "保存并确认" : "保存归类"}</button>
      ${m.status === "ok" ? `<button class="btn sm" id="cfPend">改回待确认</button>` : ""}</div>`;
  }
  function bindClassify(m) {
    const save = async (status) => {
      const folders = $$('input[name="cf"]:checked').map((c) => c.value);
      const sensitive = $("#cfSens").checked;
      try {
        S.doc = await api("api/meetings/" + m.id, { method: "PUT", json: { folders, sensitive, status } });
        toast(status === "pending" ? "已改回待确认" : "已保存"); renderPreview(); await loadTree();
        if (S.q) doSearch(S.q, true); else loadList();
      } catch (e) { toast(e.message, true); }
    };
    $("#cfSave").onclick = () => save("ok");
    const p = $("#cfPend"); if (p) p.onclick = () => save("pending");
  }


  // ------------------------------------------------------------ 提问
  const ASK = { thread: [], busy: false, folder: "" };
  const SUGGEST = ["最近一个月各区域 CNY 准备得怎么样？", "我们和李子园比，会上提到过哪些差距？", "盒马相关的会议里定了哪些事？", "上周开了哪些会？"];
  function renderAsk() {
    const folders = S.me.folders || [];
    app.innerHTML = `<div class="ask"><div class="ask-inner">
      <div class="ask-hero" ${ASK.thread.length ? "hidden" : ""}><div class="ask-logo"><svg width="26" height="26" viewBox="0 0 18 18" aria-hidden="true"><rect x="2" y="7" width="2" height="4" rx="1" fill="#8e8e93"/><rect x="6" y="4" width="2" height="10" rx="1" fill="#55555a"/><rect x="10" y="2" width="2" height="14" rx="1" fill="#3a3a3c"/><rect x="14" y="6" width="2" height="6" rx="1" fill="#8e8e93"/></svg></div><h2>问问会议记录</h2>
        <p>根据${S.me.see_all ? "全公司" : "「研发市场销售」"}的会议摘要和原文回答，每个要点都标出处，点一下就能打开那场会。</p>
        <div class="chips">${SUGGEST.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div></div>
      <div id="thread"></div></div>
      <form class="ask-bar" id="askForm"><select id="askScope" title="在哪些会议里找">${S.me.see_all ? `<option value="">全部会议</option>` : ""}${folders.map((f) => `<option value="${esc(f)}" ${ASK.folder === f ? "selected" : ""}>${esc(f)}</option>`).join("")}</select>
        <textarea id="askInput" rows="1" placeholder="输入问题，例如：浙江区域 CNY 的回款目标是多少？"></textarea>
        <button class="btn primary" id="askGo">提问</button>${ASK.thread.length ? `<button type="button" class="btn" id="askNew" title="清空对话，开始新话题">新话题</button>` : ""}</form></div>`;
    drawThread();
    const inp = $("#askInput");
    inp.oninput = () => { inp.style.height = "auto"; inp.style.height = Math.min(inp.scrollHeight, 160) + "px"; };
    inp.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#askForm").requestSubmit(); } };
    $("#askScope").onchange = (e) => { ASK.folder = e.target.value; };
    $("#askForm").onsubmit = (e) => { e.preventDefault(); sendAsk(inp.value); };
    $$(".chip").forEach((c) => c.onclick = () => sendAsk(c.dataset.q));
    const nw = $("#askNew"); if (nw) nw.onclick = () => { ASK.thread = []; renderAsk(); };
    inp.focus();
  }
  function answerHtml(t, sources) {
    const by = Object.fromEntries((sources || []).map((s) => [s.n, s]));
    return md(t).replace(/\[(\d{1,2})\]/g, (m0, n) => by[n] ? `<a class="cite" data-n="${n}" title="${esc(by[n].title)}">${n}</a>` : m0);
  }
  function drawThread() {
    const el = $("#thread"); if (!el) return;
    el.innerHTML = ASK.thread.map((t, i) => {
      let a;
      if (t.pending) a = `<div class="a pending"><span class="dots"><i></i><i></i><i></i></span><span id="askWait">正在翻会议、整理回答…</span></div>`;
      else if (t.error) a = `<div class="a"><div class="notice warn">${esc(t.error)}</div></div>`;
      else {
        let cited = t.sources.filter((s) => s.cited);
        if (!cited.length) cited = t.sources.slice(0, 8);
        const src = cited.length ? `<div class="srcs"><div class="srcs-h">出处 · ${cited.length} 处</div>${cited.map((s) => `<div class="src" data-i="${i}" data-n="${s.n}"><span class="n">${s.n}</span><div><div class="st">${esc(s.title)}</div><div class="sm">${esc((s.date || "").slice(0, 10) || "日期不详")} · ${s.kind === "material" ? `会议材料 第 ${s.page} 页` : s.kind === "summary" ? "摘要" : "原文"}</div><div class="sx">${esc(plain(s.text).slice(0, 120))}…</div></div></div>`).join("")}</div>` : "";
        a = `<div class="a"><div class="md">${answerHtml(t.answer, t.sources)}</div>${src}
          <div class="a-note">回答里的数字和说法来自会议发言，未经核实；重要决定请点出处看原文。</div><div class="a-foot"><span class="muted">${t.seconds} 秒${t.vector ? "" : " · 只用了关键词检索"}${t.range && (t.range[0] || t.range[1]) ? ` · 时间 ${t.range[0] || "…"} ~ ${t.range[1] || "今天"}` : ""}</span>
          <button class="rate ${t.rating === 1 ? "on" : ""}" data-i="${i}" data-r="1" title="有用" aria-label="有用"><svg viewBox="0 0 24 24"><path d="M7 10v11M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.4 21H7V10l4-8a3 3 0 0 1 4 3.9z"/></svg></button><button class="rate ${t.rating === -1 ? "on" : ""}" data-i="${i}" data-r="-1" title="没用" aria-label="没用"><svg viewBox="0 0 24 24"><path d="M17 14V3M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.6 3H17v11l-4 8a3 3 0 0 1-4-3.9z"/></svg></button></div></div>`;
      }
      return `<div class="turn"><div class="q">${esc(t.q)}</div>${a}</div>`;
    }).join("");
    $$(".cite", el).forEach((c) => c.onclick = () => { const turn = c.closest(".turn"); const i = [...el.children].indexOf(turn); openSource(i, +c.dataset.n); });
    $$(".src", el).forEach((c) => c.onclick = () => openSource(+c.dataset.i, +c.dataset.n));
    $$(".rate", el).forEach((b) => b.onclick = () => rateAnswer(+b.dataset.i, +b.dataset.r));
    const last = el.lastElementChild; if (last) last.scrollIntoView({ block: "end", behavior: "smooth" });
  }
  async function sendAsk(q) {
    q = (q || "").trim(); if (!q || ASK.busy) return;
    ASK.busy = true;
    const history = ASK.thread.filter((t) => t.answer).slice(-3).map((t) => ({ q: t.q, a: t.answer }));
    const turn = { q, pending: true }; ASK.thread.push(turn);
    if (ASK.thread.length === 1) renderAsk(); else { drawThread(); }
    $("#askInput").value = "";
    try {
      // 先提交，再每隔 1.5 秒取一次结果（回答可能要一两分钟，一次请求等太久会被中台断开）
      const { job } = await api("api/ask", { method: "POST", json: { question: q, folder: ASK.folder, history } });
      const t0 = Date.now();
      let res = null, miss = 0;
      while (!res) {
        await new Promise((r) => setTimeout(r, 1500));
        if (Date.now() - t0 > 6 * 60 * 1000) throw new Error("等太久了，大模型可能很忙，请稍后再问一次");
        let r;
        try { r = await api("api/ask/job/" + job); miss = 0; }
        catch (e) { if (/找不到/.test(e.message) || ++miss >= 5) throw e; continue; }   // 网络抖一下不算失败
        if (r.pending) { turn.wait = r.seconds; const w = $("#askWait"); if (w) w.textContent = r.seconds >= 20 ? `正在翻会议、整理回答…已用 ${r.seconds} 秒` : "正在翻会议、整理回答…"; }
        else res = r;
      }
      Object.assign(turn, res, { pending: false });
    }
    catch (e) { Object.assign(turn, { pending: false, error: e.message }); }
    ASK.busy = false;
    if (ASK.thread.length === 1) renderAsk(); else drawThread();
  }
  async function rateAnswer(i, r) {
    const t = ASK.thread[i]; if (!t || !t.id) return;
    let comment = "";
    if (r === -1) comment = await askText("哪里不好？", "比如：答非所问、漏了某场会、数字不对。可以不填。");
    if (comment === null) return;
    try { await api(`api/ask/${t.id}/rate`, { method: "POST", json: { rating: r, comment } }); t.rating = r; drawThread(); toast(r > 0 ? "谢谢反馈" : "收到，我们会改进"); }
    catch (e) { toast(e.message, true); }
  }
  function askText(title, hint) {
    return new Promise((res) => {
      const m = $("#modal");
      m.innerHTML = `<div class="box"><h3>${esc(title)}</h3><textarea id="mt" rows="3" style="width:100%;border:1px solid var(--line-strong);border-radius:8px;padding:8px" placeholder="${esc(hint)}"></textarea>
        <div class="acts"><button class="btn" data-a="0">取消</button><button class="btn primary" data-a="1">提交</button></div></div>`;
      m.hidden = false; $("#mt").focus();
      m.onclick = (e) => { const a = e.target.dataset.a; if (a !== undefined || e.target === m) { m.hidden = true; res(a === "1" ? $("#mt").value : a === undefined ? null : null); } };
    });
  }
  async function openSource(i, n) {
    const t = ASK.thread[i]; const s = t && t.sources.find((x) => x.n === n); if (!s) return;
    if (s.material_id) return openMaterial(s.material_id, s.page);
    openMeetingModal(s.meeting_id, s);
  }
  async function openMeetingModal(meetingId, s) {
    s = s || { text: "", kind: "summary" };
    let m;
    try { m = await api("api/meetings/" + meetingId); } catch (e) { toast(e.message, true); return; }
    addRecent(m);
    const mats = (await api(`api/meetings/${meetingId}/materials`).catch(() => ({ items: [] }))).items;
    const box = $("#modal");
    const hl = esc(s.text.slice(0, 60));
    box.innerHTML = `<div class="box doc-modal"><div class="dm-head"><div><div class="dm-t">${esc(m.title)}</div><div class="muted" style="font-size:12.5px">${esc(m.start_time || "日期不详")} · ${(m.folders || []).join("、")}</div></div>
      <div style="display:flex;gap:6px"><a class="btn sm" href="${exportUrl({ ids: m.id })}">导出 Word</a><button class="btn sm" data-a="0">关闭</button></div></div>
      ${s.text ? `<div class="notice info">引用的这段（${s.kind === "summary" ? "摘要" : "原文"}）：${esc(plain(s.text).slice(0, 300))}${s.text.length > 300 ? "…" : ""}</div>` : ""}
      ${mats.length ? `<div class="dm-mats">材料：${mats.map((x) => `<a class="lk" data-mat="${x.id}">${esc(x.filename)}</a>`).join("　")}</div>` : ""}
      <div class="tabs"><button data-t="summary" class="${s.kind === "summary" || m.transcript_hidden ? "on" : ""}">摘要</button>${m.transcript_hidden ? "" : `<button data-t="transcript" class="${s.kind !== "summary" ? "on" : ""}">原文</button>`}</div><div id="dmBody"></div></div>`;
    box.hidden = false;
    const show = (k) => {
      $$(".doc-modal .tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === k));
      $("#dmBody").innerHTML = k === "summary" ? (m.summary ? `<div class="md">${md(m.summary)}</div>` : `<div class="muted">没有摘要</div>`) : (m.transcript ? `<div class="transcript">${transcriptHtml(m.transcript)}</div>` : `<div class="muted">没有原文</div>`);
      // 滚到引用的位置
      const key = (s.text || "").split("\n").map((x) => plain(x.replace(/^\[[^\]]+\]\s*/, "")).split(/[：:]/).pop().trim()).find((x) => x.length > 8);
      if (key) { const hit = [...$("#dmBody").querySelectorAll("p,li,h2,h3,h4,blockquote")].find((p) => p.textContent.includes(key.slice(0, 12))); if (hit) { hit.classList.add("hit"); setTimeout(() => hit.scrollIntoView({ block: "center" }), 50); } }
    };
    $$(".doc-modal .tabs button").forEach((b) => b.onclick = () => show(b.dataset.t));
    $$(".dm-mats [data-mat]").forEach((a) => a.onclick = () => openMaterial(+a.dataset.mat));
    show(s.kind === "summary" || m.transcript_hidden ? "summary" : "transcript");
    box.onclick = (e) => { if (e.target.dataset.a === "0" || e.target === box) box.hidden = true; };
  }



  // ------------------------------------------------------------ 会议材料（PDF）：查看、会议档案里的列表、会议下的卡片
  const fmtSize = (b) => b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
  const matImg = (id, p, w) => `api/materials/${id}/page/${p}?w=${w || 1400}`;
  function matCards(list) {
    if (!list.length) return `<div class="muted">没有材料</div>`;
    return `<div class="mat-cards">${list.map((x) => `<div class="mc" data-mat="${x.id}"><img loading="lazy" src="${matImg(x.id, 1, 320)}" alt=""><div class="mc-t">${esc(x.filename)}</div><div class="mc-m">${x.pages || 0} 页 · ${esc(x.date || "")}</div></div>`).join("")}</div>`;
  }
  async function loadMats() {
    const el = $("#list");
    const F = S.matF || (S.matF = { folder: "", month: "", q: "" });
    if (!$("#mfBar", el)) el.innerHTML = `<div class="list-head"><div class="t">会议材料</div><div class="s" id="mfDesc"></div>
      <div class="mf-bar" id="mfBar"><select id="mfFolder" ${(S.me.folders || []).length < 2 ? "hidden" : ""}><option value="">全部文件夹</option>${(S.me.folders || []).map((f) => `<option ${F.folder === f ? "selected" : ""}>${esc(f)}</option>`).join("")}</select>
        <select id="mfMonth"><option value="">全部月份</option></select><input id="mfQ" placeholder="在材料里搜" value="${esc(F.q)}"></div></div><div class="items" id="mfItems"></div>`;
    $("#mfItems").innerHTML = `<div class="muted" style="padding:14px 16px">加载中…</div>`;
    let r; try { r = await api("api/materials?" + new URLSearchParams(F)); } catch (e) { $("#mfItems").innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    $("#mfMonth").innerHTML = `<option value="">全部月份</option>` + r.months.map((m) => `<option value="${m.ym}" ${F.month === m.ym ? "selected" : ""}>${fmtMonth(m.ym)}（${m.n}）</option>`).join("");
    $("#mfDesc").textContent = `${r.items.length} 份 PDF${F.folder || F.month || F.q ? "（已筛选）" : ""} · 挂了会议的也能在那场会的「材料」里看到`;
    let h = "";
    if (!r.items.length) h = `<div class="empty-state"><div><div class="big">${GLYPH}</div>${F.folder || F.month || F.q ? "没有符合的材料" : "还没有材料"}</div></div>`;
    for (const x of r.items) {
      h += `<div class="item ${S.curMat === x.id ? "on" : ""}" data-mat="${x.id}"><div class="title">${mark(esc(x.filename))}</div>
        <div class="meta"><span>${esc(x.date || "")}</span><span>${x.pages || 0} 页</span>${x.status !== "ok" ? `<span class="warn">读取中</span>` : ""}</div>
        <div class="tags">${x.meeting ? `<span class="tag">会议：${esc(x.meeting.title.slice(0, 22))}</span>` : x.folder ? folderTag(x.folder) + `<span class="tag">没挂会议</span>` : ""}${x.match_status === "pending" ? `<span class="tag warn">待核对</span>` : ""}${x.sensitive ? `<span class="tag bad">敏感</span>` : ""}</div></div>`;
    }
    $("#mfItems").innerHTML = h;
    $$("#mfItems .item").forEach((it) => it.onclick = () => { S.curMat = +it.dataset.mat; $$("#mfItems .item").forEach((i) => i.classList.toggle("on", i === it)); $("#kb").classList.add("show-doc"); renderMaterial($("#preview"), S.curMat); });
    $("#mfFolder").onchange = (e) => { F.folder = e.target.value; F.month = ""; loadMats(); };
    $("#mfMonth").onchange = (e) => { F.month = e.target.value; loadMats(); };
    let t = null; $("#mfQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value.trim(); S.terms = F.q ? [F.q] : []; loadMats(); }, 350); };
  }
  async function renderMaterial(el, id, page, inModal) {
    el.innerHTML = `<div class="empty-state muted">加载中…</div>`;
    let m; try { m = await api("api/materials/" + id); } catch (e) { el.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    const pages = m.page_list || [];
    el.innerHTML = `<div class="doc mat-doc">${inModal ? "" : `<button class="btn sm back" id="back">← 返回列表</button>`}
      <div class="mat-head"><div><h1 class="dt">${esc(m.filename)}</h1>
        <div class="facts"><span><b>日期</b>${esc(m.date || "—")}</span><span><b>页数</b>${m.pages || 0}</span><span><b>大小</b>${fmtSize(m.size || 0)}</span>${m.meeting ? `<span><b>会议</b><a class="lk" id="matMeet">${esc(m.meeting.title)}</a></span>` : m.folder ? `<span><b>文件夹</b>${esc(m.folder)}</span>` : ""}</div></div>
        <div class="mat-act"><a class="btn sm" href="api/materials/${m.id}/file">下载 PDF</a>${inModal ? `<button class="btn sm" data-a="0">关闭</button>` : ""}</div></div>
      ${m.status !== "ok" ? `<div class="notice warn">还在读取（${m.progress || 0} / ${m.pages || "?"} 页），稍后再看</div>` : ""}
      ${pages.length > 1 ? `<div class="mat-jump">${pages.map((p) => `<button data-go="${p.page_no}">${p.page_no}</button>`).join("")}</div>` : ""}
      ${pages.map((p) => `<section class="mp" id="mp${id}-${p.page_no}"><div class="mp-n">第 ${p.page_no} 页${p.source && p.source.includes("ocr") ? `<span>含图片识别的文字</span>` : p.source === "image" ? `<span>图片页，没有识别文字</span>` : ""}</div>
        <img loading="lazy" src="${matImg(id, p.page_no)}" alt="第 ${p.page_no} 页">
        ${p.text ? `<details><summary>这一页的文字</summary><div class="mp-t">${mark(esc(p.text))}</div></details>` : ""}</section>`).join("")}</div>`;
    const b = $("#back", el); if (b) b.onclick = () => $("#kb").classList.remove("show-doc");
    const mm = $("#matMeet", el); if (mm) mm.onclick = () => openMeetingModal(m.meeting.id);
    const goTo = (n) => { const t = document.getElementById(`mp${id}-${n}`); if (t) t.scrollIntoView({ block: "start", behavior: "smooth" }); };
    $$("[data-go]", el).forEach((x) => x.onclick = () => goTo(+x.dataset.go));
    if (page && page > 1) setTimeout(() => goTo(page), 300);
  }
  function openMaterial(id, page) {
    const box = $("#modal");
    box.innerHTML = `<div class="box doc-modal mat-modal" id="matBox"></div>`;
    box.hidden = false;
    renderMaterial($("#matBox"), id, page, true);
    box.onclick = (e) => { if (e.target.dataset.a === "0" || e.target === box) box.hidden = true; };
  }

  // ------------------------------------------------------------ 洞察（可视化）
  // 洞察区用彩色（用户 2026-11-24 要求），外壳仍是灰白；类别同时靠颜色和形状区分
  const TCOLOR = { 部门: "#4f63d9", 客户: "#16a3a0", 平台: "#d6458f", 产品: "#ee8a2f", 竞品: "#e0505a", 项目: "#8b5cf6", 区域: "#3b9ae1", 话题: "#c9a01f" };
  function shapeEl(type, r) {
    const c = TCOLOR[type] || "#8e8e93";
    if (type === "产品") return svgEl("rect", { x: -r * 0.85, y: -r * 0.85, width: r * 1.7, height: r * 1.7, rx: r * 0.35, fill: c, stroke: "#fff", "stroke-width": 1.5 });
    if (type === "竞品") return svgEl("rect", { x: -r * 0.75, y: -r * 0.75, width: r * 1.5, height: r * 1.5, transform: "rotate(45)", fill: "#fff", stroke: c, "stroke-width": 2 });
    if (type === "项目") return svgEl("rect", { x: -r * 0.8, y: -r * 0.8, width: r * 1.6, height: r * 1.6, rx: 2, fill: "#fff", stroke: c, "stroke-width": 2 });
    if (type === "客户") return svgEl("circle", { r, fill: "#fff", stroke: c, "stroke-width": 2 });
    if (type === "平台") { const k = r * 1.05; return svgEl("polygon", { points: `0,${-k} ${k * 0.95},${k * 0.75} ${-k * 0.95},${k * 0.75}`, fill: c, stroke: "#fff", "stroke-width": 1.5, "stroke-linejoin": "round" }); }
    return svgEl("circle", { r, fill: c, stroke: "#fff", "stroke-width": 1.5 });
  }
  function shapeIcon(type) {
    const s = svgEl("svg", { width: 12, height: 12, viewBox: "-7 -7 14 14", "aria-hidden": "true" });
    s.appendChild(shapeEl(type, 5));
    return s.outerHTML;
  }
  const INS = { tab: "cockpit", days: 90, types: ["客户", "平台", "产品", "竞品", "项目", "区域", "话题"], raf: null };
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  function renderInsight() {
    cancelAnimationFrame(INS.raf);
    const tabs = [["cockpit", "经营驾驶舱"], ["graph", "知识图谱"], ["collab", "部门协作"]];
    app.innerHTML = `<div class="ins"><div class="ins-bar"><div class="subnav">${tabs.map(([k, n]) => `<button data-k="${k}" class="${INS.tab === k ? "on" : ""}">${n}</button>`).join("")}</div><div id="insOpts" class="ins-opts"></div></div><div id="insBody" class="ins-body"></div></div>`;
    $$(".ins-bar .subnav button").forEach((b) => b.onclick = () => { INS.tab = b.dataset.k; renderInsight(); });
    ({ cockpit: insCockpit, graph: insGraph, collab: insCollab })[INS.tab]();
  }
  const daysSel = () => `<select id="insDays">${[[30, "近 30 天"], [90, "近 90 天"], [180, "近半年"], [365, "近一年"]].map(([d, n]) => `<option value="${d}" ${INS.days === d ? "selected" : ""}>${n}</option>`).join("")}</select>`;
  function bindDays(fn) { const d = $("#insDays"); if (d) d.onchange = () => { INS.days = +d.value; fn(); }; }
  const emptyIns = (msg) => `<div class="empty-state"><div><div class="big">${GLYPH}</div>${msg}</div></div>`;

  // ------------------------------------------------------------ 经营驾驶舱（设计说明 docs/经营驾驶舱.md）
  // 定位：老板 / 负责人每周看一次，3 分钟知道“各部门会上说了什么、哪些事要我关注”；每条都能点开原会议、一键追问
  // 卡片由后端 cockpit.CARDS 决定顺序，这里按 key 找渲染函数；以后加卡片两边各加一个函数
  const CK = { period: "14d", folder: "" };
  const ckTrack = (card, action) => api("api/insights/track", { method: "POST", json: { card, action } }).catch(() => {});
  const mmdd = (d) => (d || "").slice(5, 10);
  const spark = (arr) => { const mx = Math.max(1, ...arr); return `<svg class="spark" viewBox="0 0 ${arr.length * 7} 20">${arr.map((v, i) => `<rect x="${i * 7}" y="${20 - Math.max(1.5, v / mx * 20)}" width="5" height="${Math.max(1.5, v / mx * 20)}" rx="1" fill="${i === arr.length - 1 ? "currentColor" : "#d9dde8"}"/>`).join("")}</svg>`; };
  const deltaTag = (n, p) => { const d = n - p; return d === 0 ? `<span class="dlt">持平</span>` : `<span class="dlt ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.abs(d)}</span>`; };
  const ttl = (t) => esc((t || "").replace(/^\d{1,2}[-./]\d{1,2}\s*/, ""));   // 标题开头的日期和后面重复，去掉
  const srcLine = (x) => `<div class="ck-src" data-m="${x.id}"><span>${mmdd(x.date)}</span>${ttl(x.title)}</div>`;
  const ckEmpty = (msg) => `<div class="ck-empty">${msg}</div>`;

  const COCKPIT_CARDS = {
    attention(c) {
      if (!c.items.length) return ckEmpty("这段时间会上没有提到明显的风险或问题");
      return c.items.map((x, i) => `<div class="att">
        <div class="att-top"><span class="st ${x.status === "持续" ? "keep" : "new"}">${x.status === "持续" ? "持续 · 自 " + mmdd(x.since) : "新出现"}</span><span class="att-meta">${x.meetings} 场会提到${x.folders.length ? " · " + x.folders.map(esc).join("、") : ""} · 最近 ${mmdd(x.last)}</span></div>
        <div class="att-t">${esc(x.text)}</div>
        <div class="att-act"><button class="lk" data-src="${i}">看原会议（${x.sources.length}）</button></div>
        <div class="att-src" id="attSrc${i}" hidden>${x.sources.map(srcLine).join("")}</div></div>`).join("") +
        (c.total > c.items.length ? `<div class="ck-more">另有 ${c.total - c.items.length} 条只在单场会里提过，可在会议档案里搜</div>` : "");
    },
    momentum(c) {
      let k = 0;
      const row = (x, dir) => { const i = k++; return `<div class="mo" data-mo="${i}">${shapeIcon(x.type)}<span class="mo-n">${esc(x.name)}</span><span class="mo-t">${x.type}</span><span class="mo-s" style="color:${dir === "up" ? "#e0505a" : "#3b9ae1"}">${spark(x.spark)}</span><span class="mo-v">${x.before} → <b>${x.recent}</b></span></div>
        <div class="att-src mo-src" id="moSrc${i}" hidden>${x.sources.length ? x.sources.map(srcLine).join("") : '<div class="ck-src">这一期没有提到</div>'}</div>`; };
      if (!c.up.length && !c.down.length) return ckEmpty("和之前比没有明显变化");
      return `<div class="mo-h">升温<span>这一期提得明显更多</span></div>${c.up.map((x) => row(x, "up")).join("") || ckEmpty("没有")}
        ${c.down.length ? `<div class="mo-h" style="margin-top:12px">降温<span>以前常提、这一期几乎没提</span></div>${c.down.map((x) => row(x, "down")).join("")}` : ""}
        <div class="ck-more">数字是“平均每期场次 → 这一期场次”，点一行看是哪几场会</div>`;
    },
    decisions(c) {
      if (!c.groups.length) return ckEmpty("这段时间会上没有记录到明确的决议");
      return c.groups.map((g) => `<div class="dg"><div class="dg-h">${esc(g.folder)}<span>${g.count} 项</span></div>${g.items.map((x) => `<div class="dc" data-m="${x.id}"><div>${esc(x.text)}</div><div class="dc-m">${mmdd(x.date)} · ${ttl(x.title)}${x.times > 1 ? ` · ${x.times} 场会都提到` : ""}</div></div>`).join("")}${g.count > g.items.length ? `<div class="ck-more">还有 ${g.count - g.items.length} 项</div>` : ""}</div>`).join("");
    },
    numbers(c) {
      if (!c.groups.length) return ckEmpty("这段时间会上没有提到具体数字");
      return c.groups.map((g) => `<div class="ng"><div class="ng-h">${esc(g.label)}<span>${g.count} 处</span></div>${g.items.map((x) => `<div class="nm" data-m="${x.id}"><b>${esc(x.value)}${esc(x.unit)}</b><span class="nm-c">${esc(x.name !== g.label ? x.name + " · " : "")}${esc(x.text)}</span><span class="nm-d">${x.times > 1 ? x.times + " 场会 · " : ""}${mmdd(x.date)}</span></div>`).join("")}</div>`).join("");
    },
    pulse(c) {
      if (!c.items.length) return ckEmpty("这段时间没有会议");
      return `<div class="pulse">${c.items.map((x) => `<div class="pl ${CK.folder || (CK.folders || []).length < 2 ? "" : "click"}" data-f="${esc(x.folder)}">
        <div class="pl-h"><span>${esc(x.folder)}</span><span class="pl-g">${x.group}</span></div>
        <div class="pl-n">${x.meetings}<small>场会</small>${deltaTag(x.meetings, x.prev)}</div>
        <div class="pl-c"><span class="${x.risks ? "r" : ""}">风险 ${x.risks}</span><span>决议 ${x.decisions}</span></div>
        <div class="pl-t">${x.top.map((t) => `<span>${shapeIcon(t.type)}${esc(t.name)}</span>`).join("") || '<span class="muted">—</span>'}</div></div>`).join("")}</div>
        ${CK.folder || (CK.folders || []).length < 2 ? "" : `<div class="ck-more">点一个部门，整个驾驶舱只看这个部门</div>`}`;
    },
    rhythm(c) {
      const mx = Math.max(1, ...c.trend), W = 600, H = 90, bw = W / c.trend.length;
      return `<svg viewBox="0 0 ${W} ${H}" class="rhythm">${c.trend.map((v, i) => { const h = (v / mx) * (H - 34); return `<rect x="${i * bw + 8}" y="${H - 18 - h}" width="${bw - 16}" height="${Math.max(h, 1)}" rx="3" fill="${i === c.trend.length - 1 ? "#4f63d9" : "#c3ccf4"}"><title>${c.labels[i]} 那周：${v} 场</title></rect><text x="${i * bw + bw / 2}" y="${H - 4}" text-anchor="middle" font-size="10" fill="#8e8e93">${c.labels[i]}</text>${v ? `<text x="${i * bw + bw / 2}" y="${H - 22 - h}" text-anchor="middle" font-size="10" fill="#55555a">${v}</text>` : ""}`; }).join("")}</svg>`;
    },
  };
  const CK_LAYOUT = { attention: "w7", momentum: "w5", decisions: "w7", numbers: "w5", pulse: "w12", rhythm: "w12" };

  async function insCockpit() {
    const el = $("#insBody");
    const opts = () => {
      $("#insOpts").innerHTML = `<div class="subnav ck-per">${(CK.periods || []).map((p) => `<button data-p="${p.key}" class="${CK.period === p.key ? "on" : ""}">${p.label}</button>`).join("")}</div>` +
        ((CK.folders || []).length > 1 ? `<select id="ckFolder"><option value="">全部部门</option>${CK.folders.map((f) => `<option ${CK.folder === f ? "selected" : ""}>${esc(f)}</option>`).join("")}</select>` : "");
      $$(".ck-per button").forEach((b) => b.onclick = () => { CK.period = b.dataset.p; ckTrack("cockpit", "period"); insCockpit(); });
      const fs = $("#ckFolder"); if (fs) fs.onchange = () => { CK.folder = fs.value; ckTrack("cockpit", "folder"); insCockpit(); };
    };
    if (!CK.periods) $("#insOpts").innerHTML = ""; else opts();
    el.innerHTML = emptyIns("加载中…");
    let d; try { d = await api("api/insights/cockpit?" + new URLSearchParams({ period: CK.period, folder: CK.folder })); } catch (e) { el.innerHTML = emptyIns(esc(e.message)); return; }
    Object.assign(CK, { periods: d.periods, folders: d.folders, folder: d.folder, period: d.period.key }); opts();
    if (!CK.viewed) { CK.viewed = true; ckTrack("cockpit", "view"); }
    const s = d.summary, f = d.freshness, cv = d.coverage;
    const flags = [];
    if (f.latest_meeting) flags.push(`<span class="flag">会议记录截至 ${mmdd(f.latest_meeting)}</span>`);
    if (f.stale) flags.push(`<span class="flag warn">已经 ${f.days_since_import} 天没导入新听记</span>`);
    if (cv.meetings && cv.extracted < cv.meetings) flags.push(`<span class="flag warn" title="还没整理的会不会出现在下面的关注、决议、数字里">这期 ${cv.meetings} 场会还有 ${cv.meetings - cv.extracted} 场没整理，内容不全</span>`);
    if (d.pending) flags.push(`<span class="flag click" id="ckPend">待确认 ${d.pending} 场</span>`);
    const head = `<div class="ck-head"><div class="ck-sum"><span class="ck-range">${d.folder ? esc(d.folder) + " · " : ""}${d.period.label}<small>${mmdd(d.period.start)} ~ ${mmdd(d.period.end)}</small></span>
        <span><b>${s.meetings}</b> 场会${deltaTag(s.meetings, s.prev)}</span>${d.folder || d.folders.length < 2 ? "" : `<span><b>${s.depts}</b> 个部门</span>`}<span><b>${s.attention}</b> 件事要关注</span><span><b>${s.decisions}</b> 项决定</span>
        ${d.folder ? `<button class="lk" id="ckAll">← 看全部部门</button>` : ""}</div><div class="ck-flags">${flags.join("")}</div></div>`;
    if (!s.meetings && !d.cards.some((c) => c.key === "rhythm")) { el.innerHTML = head + emptyIns("这段时间没有会议"); return; }
    el.innerHTML = `<div class="cockpit2">${head}<div class="ck-grid">${d.cards.map((c) => `<section class="ck-card ${CK_LAYOUT[c.key] || "w6"}" data-card="${c.key}">
        <div class="ck-ch"><h3>${esc(c.title)}</h3><span>${esc(c.desc || "")}</span></div>
        <div class="ck-cb">${c.error ? ckEmpty(esc(c.error)) : (COCKPIT_CARDS[c.key] ? COCKPIT_CARDS[c.key](c) : "")}</div></section>`).join("")}</div></div>`;
    // 交互：点开会议 / 追问 / 部门下钻，并记点击（只记卡片和动作，不记人）
    $$("[data-m]", el).forEach((x) => x.onclick = () => { ckTrack(x.closest("[data-card]").dataset.card, "open"); openMeetingModal(+x.dataset.m); });
        $$("[data-src]", el).forEach((b) => b.onclick = () => { const box = $("#attSrc" + b.dataset.src); box.hidden = !box.hidden; if (!box.hidden) ckTrack("attention", "expand"); });
    $$(".mo", el).forEach((r) => r.onclick = () => { const box = $("#moSrc" + r.dataset.mo); box.hidden = !box.hidden; if (!box.hidden) ckTrack("momentum", "expand"); });
    $$(".pl.click", el).forEach((p) => p.onclick = () => { CK.folder = p.dataset.f; ckTrack("pulse", "drill"); insCockpit(); el.scrollTop = 0; });
    const all = $("#ckAll"); if (all) all.onclick = () => { CK.folder = ""; insCockpit(); };
    const pend = $("#ckPend"); if (pend) pend.onclick = () => { S.sel = { folder: "", month: "", pending: true }; go("kb"); };
  }

  async function insGraph() {
    $("#insOpts").innerHTML = daysSel() + `<span class="legend">${Object.entries(TCOLOR).map(([t, c]) => `<label class="lg ${t === "部门" || INS.types.includes(t) ? "" : "off"}" data-t="${t}">${shapeIcon(t)}${t}</label>`).join("")}</span>`;
    bindDays(insGraph);
    $$(".lg").forEach((l) => l.onclick = () => { const t = l.dataset.t; if (t === "部门") return; INS.types = INS.types.includes(t) ? INS.types.filter((x) => x !== t) : [...INS.types, t]; insGraph(); });
    const el = $("#insBody"); el.innerHTML = emptyIns("加载中…");
    let d; try { d = await api("api/insights/graph?" + new URLSearchParams({ days: INS.days, types: INS.types.join(",") })); } catch (e) { el.innerHTML = emptyIns(esc(e.message)); return; }
    if (d.nodes.length < 2) { el.innerHTML = emptyIns("还没有足够的数据画图谱：需要先在「管理 → 模型与检索」里完成会议信息抽取"); return; }
    el.innerHTML = `<div class="graph-wrap"><svg id="gsvg"></svg><div class="gside" id="gside"><div class="muted">点任意一个点，看相关的会议。<br>滚轮缩放，拖动空白处平移。<br>近 ${d.days} 天 ${d.meetings} 场会。</div></div></div>`;
    forceGraph($("#gsvg"), d.nodes, d.edges, async (n) => {
      const side = $("#gside"); side.innerHTML = `<div class="gs-h">${shapeIcon(n.type)}${esc(n.name)}<span class="muted">${n.type} · ${n.count} 场</span></div><div class="muted">加载中…</div>`;
      const r = await api("api/insights/node?" + new URLSearchParams({ id: n.id, days: INS.days }));
      const fixBox = S.me.is_admin && n.type !== "部门" ? `<div class="tfix"><div class="tf-h">分错了？（只有管理员能看到）</div>
          <div class="tf-row"><span>改成</span>${["客户", "平台", "产品", "竞品", "项目", "区域", "话题"].filter((t) => t !== n.type).map((t) => `<button class="btn sm" data-tt="${t}">${shapeIcon(t)}${t}</button>`).join("")}</div>
          <div class="tf-row"><span>并到</span><input id="tfInto" placeholder="另一个词的标准写法，如 味动力"><button class="btn sm" id="tfMerge">合并</button></div>
          <div class="tf-row"><button class="btn sm" id="tfHide">不在图谱和报告里显示</button></div></div>` : "";
      side.innerHTML = `<div class="gs-h">${shapeIcon(n.type)}${esc(n.name)}<span class="muted">${n.type} · ${n.count} 场</span></div>` +
        `<button class="btn sm" id="gAsk" style="margin:4px 0 10px">带着「${esc(n.name)}」去提问</button>` + fixBox +
        r.items.map((m) => `<div class="li" data-m="${m.id}"><div>${esc(m.title)}</div><div class="lm">${esc((m.start_time || "").slice(0, 10))}</div></div>`).join("");
      $$(".li", side).forEach((x) => x.onclick = () => openMeetingModal(+x.dataset.m));
      const fixTerm = async (action, target, msg) => { try { await api("api/admin/terms", { method: "POST", json: { name: n.name, action, target } }); toast(msg + "，可在「管理 → 关键词」撤销"); insGraph(); } catch (e) { toast(e.message, true); } };
      $$("[data-tt]", side).forEach((b) => b.onclick = () => fixTerm("type", b.dataset.tt, `「${n.name}」改成${b.dataset.tt}`));
      if ($("#tfHide")) {
        $("#tfHide").onclick = () => fixTerm("hide", "", `「${n.name}」不再显示`);
        $("#tfMerge").onclick = () => { const t = $("#tfInto").value.trim(); if (!t) return toast("先填要并到哪个词", true); fixTerm("merge", t, `「${n.name}」已并到「${t}」`); };
      }
      $("#gAsk").onclick = () => { go("ask"); setTimeout(() => { const i = $("#askInput"); if (i) { i.value = `最近会议里关于「${n.name}」都讨论了什么？有哪些决定和问题？`; i.focus(); i.dispatchEvent(new Event("input")); } toast("问题已填好，确认后点“提问”才会发出"); }, 50); };
    });
  }
  // 力导向布局（自己实现，不依赖外部库）：节点互相排斥、连线像弹簧、整体向中心收拢；一边算一边画，看起来是“动”的
  function forceGraph(svg, nodes, edges, onPick) {
    const W = svg.clientWidth || 900, H = svg.clientHeight || 600;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const maxC = Math.max(...nodes.map((n) => n.count));
    const N = nodes.map((n, i) => ({ ...n, r: n.type === "部门" ? 12 + 16 * Math.sqrt(n.count / maxC) : 5 + 14 * Math.sqrt(n.count / maxC),
      x: W / 2 + Math.cos(i * 2.4) * (60 + i * 3), y: H / 2 + Math.sin(i * 2.4) * (60 + i * 3), vx: 0, vy: 0 }));
    const idx = Object.fromEntries(N.map((n, i) => [n.id, i]));
    const maxW = Math.max(...edges.map((e) => e.w), 1);
    const E = edges.filter((e) => idx[e.s] !== undefined && idx[e.t] !== undefined).map((e) => ({ a: N[idx[e.s]], b: N[idx[e.t]], w: e.w }));
    const nb = N.map(() => new Set());
    E.forEach((e) => { nb[idx[e.a.id]].add(e.b.id); nb[idx[e.b.id]].add(e.a.id); });
    const view = { x: 0, y: 0, k: 1 };
    const g = svgEl("g"); svg.appendChild(g);
    const gl = svgEl("g"); const gn = svgEl("g"); g.appendChild(gl); g.appendChild(gn);
    const lines = E.map((e) => { const l = svgEl("line", { stroke: "#c9cfe3", "stroke-width": 0.6 + 3.4 * (e.w / maxW), "stroke-opacity": 0.55 }); gl.appendChild(l); return l; });
    const circles = N.map((n) => {
      const gg = svgEl("g", { class: "gnode" });
      if (n.type === "部门") gg.appendChild(svgEl("circle", { r: n.r + 6, fill: "#3a3a3c", "fill-opacity": 0.07 }));
      gg.appendChild(shapeEl(n.type, n.r));
      const t = svgEl("text", { y: n.r + 12, "text-anchor": "middle", "font-size": n.type === "部门" ? 12.5 : 11, "font-weight": n.type === "部门" ? 600 : 400, fill: "#3a3a3c" });
      t.textContent = n.name; gg.appendChild(t);
      const title = svgEl("title"); title.textContent = `${n.name}（${n.type}）· ${n.count} 场会`; gg.appendChild(title);
      gg.onmouseenter = () => hl(n); gg.onmouseleave = () => hl(null);
      gg.onclick = (ev) => { ev.stopPropagation(); onPick(n); };
      gn.appendChild(gg); return gg;
    });
    function hl(n) {
      circles.forEach((c, i) => c.style.opacity = !n || N[i].id === n.id || nb[idx[n.id]].has(N[i].id) ? 1 : 0.15);
      lines.forEach((l, i) => l.style.strokeOpacity = !n ? 0.55 : (E[i].a.id === n.id || E[i].b.id === n.id ? 0.9 : 0.05));
    }
    let alpha = 1;
    const REP_K = Math.max(2500, (W * H) / Math.max(N.length, 1) * 0.9);   // 画布越大、点越少，排得越开
    function fit(animate) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of N) { x0 = Math.min(x0, n.x - n.r - 40); y0 = Math.min(y0, n.y - n.r - 10); x1 = Math.max(x1, n.x + n.r + 40); y1 = Math.max(y1, n.y + n.r + 24); }
      const k = Math.min(2.2, W / (x1 - x0), H / (y1 - y0));
      view.k = k; view.x = (W - (x0 + x1) * k) / 2; view.y = (H - (y0 + y1) * k) / 2;
      if (animate) { g.style.transition = "transform .8s ease"; setTimeout(() => g.style.transition = "", 900); }
      apply();
    }
    function tick() {
      for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
        const a = N[i], b = N[j]; let dx = b.x - a.x, dy = b.y - a.y; let d2 = dx * dx + dy * dy || 1;
        const minD = a.r + b.r + 26; const f = (REP_K / d2 + (d2 < minD * minD ? 1.2 : 0)) * alpha; const d = Math.sqrt(d2);
        dx /= d; dy /= d; a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      }
      for (const e of E) {
        const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        const target = 110 + e.a.r + e.b.r; const f = (d - target) * 0.012 * Math.min(1, 0.3 + e.w / maxW) * alpha;
        e.a.vx += dx / d * f; e.a.vy += dy / d * f; e.b.vx -= dx / d * f; e.b.vy -= dy / d * f;
      }
      for (const n of N) {
        n.vx += (W / 2 - n.x) * 0.004 * alpha; n.vy += (H / 2 - n.y) * 0.004 * alpha;
        n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
      }
      E.forEach((e, i) => { const l = lines[i]; l.setAttribute("x1", e.a.x); l.setAttribute("y1", e.a.y); l.setAttribute("x2", e.b.x); l.setAttribute("y2", e.b.y); });
      N.forEach((n, i) => circles[i].setAttribute("transform", `translate(${n.x},${n.y})`));
      alpha *= 0.985;
      if (alpha > 0.02 && document.body.contains(svg)) INS.raf = requestAnimationFrame(tick); else fit(true);
    }
    const apply = () => { g.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`; g.style.transformOrigin = "0 0"; };
    tick();
    svg.addEventListener("wheel", (e) => { e.preventDefault(); const k = Math.max(0.4, Math.min(3, view.k * (e.deltaY < 0 ? 1.1 : 0.9))); const r = svg.getBoundingClientRect(); const mx = (e.clientX - r.left) * W / r.width, my = (e.clientY - r.top) * H / r.height; view.x = mx - (mx - view.x) * k / view.k; view.y = my - (my - view.y) * k / view.k; view.k = k; apply(); }, { passive: false });
    let drag = null;
    svg.addEventListener("pointerdown", (e) => { if (e.target === svg) { drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; svg.setPointerCapture(e.pointerId); } });
    svg.addEventListener("pointermove", (e) => { if (drag) { const r = svg.getBoundingClientRect(); view.x = drag.vx + (e.clientX - drag.x) * W / r.width; view.y = drag.vy + (e.clientY - drag.y) * H / r.height; apply(); } });
    svg.addEventListener("pointerup", () => { drag = null; });
  }

  // ------------------------------------------------------------ 部门协作（设计说明 docs/部门协作.md）
  // 回答：哪些事是跨部门的、有没有拉通（共同会议）、哪两个部门联系最紧、某个部门和谁协作、它特有的关注点
  // 不调大模型；点击只展开会议列表
  const CB = { filter: "all", sel: null };
  const CB_COL = { 板块: "#4f63d9", 上海食品: "#16a3a0", 子公司: "#ee8a2f" };
  async function insCollab() {
    $("#insOpts").innerHTML = daysSel(); bindDays(() => { CB.sel = null; insCollab(); });
    const el = $("#insBody"); el.innerHTML = emptyIns("加载中…");
    let d; try { d = await api("api/insights/collab?" + new URLSearchParams({ days: INS.days })); } catch (e) { el.innerHTML = emptyIns(esc(e.message)); return; }
    if (d.depts.length < 2) { el.innerHTML = emptyIns("你能看到的只有一个部门，没有部门之间的关系可看"); return; }
    if (!CB.viewed) { CB.viewed = true; ckTrack("collab", "view"); }
    const sm = d.summary, gcol = (g) => CB_COL[g] || "#8e8e93";
    const dept = Object.fromEntries(d.depts.map((x) => [x.name, x]));
    el.innerHTML = `<div class="cockpit2 cb">
      <div class="ck-head"><div class="ck-sum"><span class="ck-range">近 ${d.days} 天</span>
        <span><b>${sm.depts}</b> 个部门</span><span><b>${sm.joint}</b> 场跨部门会议<small class="muted">（占 ${Math.round(sm.joint_rate * 100)}%）</small></span>
        <span><b>${sm.issues}</b> 个跨部门议题</span><span><b>${sm.gaps}</b> 个没有共同会议</span></div>
        <div class="ck-flags"><span class="flag"><i class="lgd" style="background:${CB_COL.板块}"></i>业务板块</span><span class="flag"><i class="lgd" style="background:${CB_COL.上海食品}"></i>上海食品职能部门</span><span class="flag"><i class="lgd" style="background:${CB_COL.子公司}"></i>子公司</span></div></div>
      <div class="ck-grid">
        <section class="ck-card w7" data-card="collab-map"><div class="ck-ch"><h3>部门关系</h3><span>实线：一起开过会；虚线：只是关心相同的事。线越粗联系越紧。点部门看详情</span></div>
          <div class="cb-map"><svg id="csvg"></svg></div></section>
        <section class="ck-card w5" data-card="collab-side"><div id="cside"></div></section>
        <section class="ck-card w12" data-card="collab-issues"><div class="ck-ch"><h3>跨部门议题</h3><span>同一个客户、平台、产品或话题，有两个以上部门都在谈（每个部门至少 2 场会）。“没有共同会议”是说这些部门的会都是各开各的，可能需要对齐</span></div>
          <div class="cb-filter" id="cbFilter"></div><div id="cbIssues"></div></section>
      </div></div>`;

    // ---- 关系图：业务板块和上海食品职能部门在上半圈，子公司在下半圈；只画重要的线
    const svg = $("#csvg"); const W = svg.clientWidth || 700, H = Math.max(420, svg.clientHeight || 460); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    // 椭圆排布，左右留出放部门名字的位置，避免名字被切掉
    const cx = W / 2, cy = H / 2, RX = Math.max(80, W / 2 - 140), RY = Math.max(80, H / 2 - 50);
    const fn = d.depts.filter((x) => x.group === "上海食品"), bot = d.depts.filter((x) => x.group === "子公司");
    const biz = d.depts.filter((x) => x.group === "板块"), half = Math.ceil(fn.length / 2);
    const top = [...fn.slice(0, half), ...biz, ...fn.slice(half)];   // 业务板块放在上方正中
    const pos = {}, maxC = Math.max(...d.depts.map((x) => x.count));
    const place = (arr, a0, a1) => arr.forEach((x, i) => { const a = arr.length === 1 ? (a0 + a1) / 2 : a0 + (a1 - a0) * i / (arr.length - 1); pos[x.name] = { x: cx + RX * Math.cos(a), y: cy + RY * Math.sin(a), a, r: 9 + 22 * Math.sqrt(x.count / maxC), d: x }; });
    if (bot.length) { place(top, -Math.PI * 0.95, -Math.PI * 0.05); place(bot, Math.PI * 0.12, Math.PI * 0.88); }
    else place(d.depts, -Math.PI / 2, Math.PI * 1.5 - 2 * Math.PI / d.depts.length);
    const gl = svgEl("g"), gn = svgEl("g"); svg.appendChild(gl); svg.appendChild(gn);
    const shown = d.pairs.filter((p) => p.on_graph), maxS = Math.max(1, ...shown.map((p) => p.score));
    const lines = shown.map((p) => {
      const a = pos[p.a], b = pos[p.b]; if (!a || !b) return null;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = 0.35;
      const e = svgEl("path", { d: `M${a.x},${a.y} Q${mx + (cx - mx) * k * 2},${my + (cy - my) * k * 2} ${b.x},${b.y}`, fill: "none", stroke: p.joint ? "#7c8ce8" : "#b9bfd0",
        "stroke-width": 1.2 + 9 * (p.score / maxS), "stroke-opacity": 0.55, "stroke-linecap": "round", "stroke-dasharray": p.joint ? "" : "5 5", class: "clink" });
      e.dataset.a = p.a; e.dataset.b = p.b;
      const hit = svgEl("path", { d: e.getAttribute("d"), fill: "none", stroke: "transparent", "stroke-width": 14, style: "cursor:pointer" });
      hit.onclick = (ev) => { ev.stopPropagation(); showPair(p); };
      gl.appendChild(e); gl.appendChild(hit); return e;
    }).filter(Boolean);
    for (const p of Object.values(pos)) {
      const g = svgEl("g", { class: "gnode", transform: `translate(${p.x},${p.y})`, style: "cursor:pointer" });
      g.appendChild(svgEl("circle", { r: p.r, fill: gcol(p.d.group), "fill-opacity": 0.9, stroke: "#fff", "stroke-width": 2 }));
      const c = Math.cos(p.a), sn = Math.sin(p.a), lx = c * (p.r + 8), ly = sn * (p.r + 8);
      const t = svgEl("text", { x: lx, y: ly + (Math.abs(c) < 0.3 ? (sn < 0 ? -2 : 12) : 4), "text-anchor": Math.abs(c) < 0.3 ? "middle" : c > 0 ? "start" : "end", "font-size": 12.5, "font-weight": 600, fill: "#2a2a2c" });
      t.textContent = p.d.name; const t2 = svgEl("tspan", { "font-weight": 400, fill: "#8e8e93", dx: 4 }); t2.textContent = p.d.count; t.appendChild(t2);
      g.appendChild(t); g.onclick = (ev) => { ev.stopPropagation(); showDept(p.d.name); };
      p.g = g; gn.appendChild(g);
    }
    svg.onclick = () => { CB.sel = null; overview(); };
    const highlight = (names, pair) => {
      const on = (n) => !names || names.includes(n);
      Object.values(pos).forEach((p) => p.g.style.opacity = on(p.d.name) ? 1 : 0.25);
      lines.forEach((e) => { const hit = pair ? (e.dataset.a === pair[0] && e.dataset.b === pair[1]) : names ? (names.includes(e.dataset.a) && names.includes(e.dataset.b)) || (names.length === 1 && (e.dataset.a === names[0] || e.dataset.b === names[0])) : true; e.style.opacity = hit ? 1 : 0.1; });
    };

    // ---- 右侧面板
    const side = $("#cside");
    const chip = (t) => `<span class="cb-chip">${shapeIcon(t.type)}${esc(t.name)}${t.n != null ? `<small>${t.n}</small>` : ""}</span>`;
    const pairRow = (p, i) => `<div class="cb-pair" data-pi="${i}"><div class="cb-pn"><span>${esc(p.a)}</span><i>⇄</i><span>${esc(p.b)}</span></div>
      <div class="cb-pm">${p.joint ? `<b>${p.joint}</b> 场共同会议 · ` : '<span class="cb-gap">没有共同会议</span> · '}共同关注 ${p.shared} 项</div>
      <div class="cb-pt">${p.top.slice(0, 4).map((t) => `<span>${shapeIcon(t.type)}${esc(t.name)}</span>`).join("")}</div></div>`;
    function overview() {
      highlight(null);
      side.innerHTML = `<div class="ck-ch"><h3>联系最紧的部门</h3><span>按共同会议和共同关注排序；点一行看详情</span></div>
        <div class="ck-cb">${d.pairs.slice(0, 8).map(pairRow).join("") || ckEmpty("没有明显的部门联系")}</div>`;
      $$(".cb-pair", side).forEach((r) => r.onclick = () => showPair(d.pairs[+r.dataset.pi]));
    }
    function back() { return `<button class="lk cb-back">← 返回总览</button>`; }
    function bindBack() { $(".cb-back", side).onclick = () => { CB.sel = null; overview(); }; $$("[data-m]", side).forEach((x) => x.onclick = () => { ckTrack("collab", "open"); openMeetingModal(+x.dataset.m); }); }
    function showPair(p) {
      ckTrack("collab", "pair"); highlight([p.a, p.b], [p.a, p.b]);
      side.innerHTML = `${back()}<div class="ck-ch" style="margin-top:6px"><h3>${esc(p.a)} ⇄ ${esc(p.b)}</h3></div>
        <div class="cb-kv"><div><b>${p.joint}</b><span>共同会议</span></div><div><b>${p.shared}</b><span>共同关注</span></div></div>
        <div class="cb-sub">一起关心的事 <span>（左：${esc(p.a)} 场次 / 右：${esc(p.b)} 场次）</span></div>
        ${p.top.map((t) => `<div class="cb-bar">${shapeIcon(t.type)}<span class="cb-bn">${esc(t.name)}</span><span class="cb-bv">${t.a}</span><span class="cb-bt"><i style="width:${Math.round(t.a / (t.a + t.b) * 100)}%;background:${gcol(dept[p.a].group)}"></i><i style="background:${gcol(dept[p.b].group)}"></i></span><span class="cb-bv">${t.b}</span></div>`).join("") || ckEmpty("没有")}
        <div class="cb-sub">共同会议</div>${p.meetings.length ? p.meetings.map(srcLine).join("") : ckEmpty("没有同时归到这两个部门的会")}`;
      bindBack();
    }
    function showDept(name) {
      const x = dept[name]; ckTrack("collab", "dept"); highlight([name]);
      side.innerHTML = `${back()}<div class="ck-ch" style="margin-top:6px"><h3><span class="dot" style="background:${gcol(x.group)}"></span>${esc(name)}</h3><span>${x.group}</span></div>
        <div class="cb-kv"><div><b>${x.count}</b><span>场会</span></div><div><b>${x.joint}</b><span>跨部门会议</span></div><div><b>${Math.round(x.joint_rate * 100)}%</b><span>跨部门比例</span></div></div>
        <div class="cb-sub">和谁联系最多</div>${x.partners.map((p) => `<div class="cb-pp" data-p="${esc(p.name)}"><b>${esc(p.name)}</b><span>${p.joint ? p.joint + " 场共同会议" : '<span class="cb-gap">没有共同会议</span>'} · ${esc(p.top.join("、"))}</span></div>`).join("") || ckEmpty("没有")}
        <div class="cb-sub">最常谈到</div><div class="cb-chips">${x.top.map(chip).join("") || "—"}</div>
        <div class="cb-sub">只有这个部门在谈 <span>（七成以上提及都在这里）</span></div><div class="cb-chips">${x.special.map(chip).join("") || '<span class="muted">没有</span>'}</div>`;
      $$(".cb-pp", side).forEach((r) => r.onclick = () => { const p = d.pairs.find((q) => (q.a === name && q.b === r.dataset.p) || (q.b === name && q.a === r.dataset.p)); if (p) showPair(p); });
      bindBack();
    }
    overview();

    // ---- 跨部门议题
    const types = ["客户", "平台", "产品", "竞品", "项目", "区域", "话题"].filter((t) => d.issues.some((x) => x.type === t));
    let showAll = false;
    const drawIssues = () => {
      $("#cbFilter").innerHTML = [["all", `全部 ${d.issues.length}`], ["gap", `没有共同会议 ${sm.gaps}`], ...types.map((t) => [t, t])].map(([k, n]) => `<button data-f="${k}" class="${CB.filter === k ? "on" : ""}">${k !== "all" && k !== "gap" ? shapeIcon(k) : ""}${n}</button>`).join("");
      $$("#cbFilter button").forEach((b) => b.onclick = () => { CB.filter = b.dataset.f; showAll = false; ckTrack("collab", "filter"); drawIssues(); });
      const full = d.issues.filter((x) => CB.filter === "all" || (CB.filter === "gap" ? x.status === "各自在谈" : x.type === CB.filter));
      const list = showAll ? full : full.slice(0, 12);
      const box = $("#cbIssues");
      box.innerHTML = list.length ? list.map((x, i) => {
        const tot = x.depts.reduce((s, y) => s + y.n, 0);
        return `<div class="cbi" data-i="${d.issues.indexOf(x)}"><div class="cbi-row">
          <span class="cbi-n">${shapeIcon(x.type)}${esc(x.name)}<small>${x.type}</small></span>
          <span class="cbi-bar">${x.depts.map((y) => `<i title="${esc(y.name)} ${y.n} 场" style="flex:${y.n};background:${gcol((dept[y.name] || {}).group)}"></i>`).join("")}</span>
          <span class="cbi-d">${x.depts.slice(0, 4).map((y) => `${esc(y.name)} <b>${y.n}</b>`).join("　")}${x.depts.length > 4 ? `　等 ${x.depts.length} 个部门` : ""}</span>
          <span class="cbi-s ${x.joint ? "ok" : "gap"}">${x.joint ? `${x.joint} 场共同会议` : "没有共同会议"}</span><span class="cbi-l">${mmdd(x.last)}</span></div>
          <div class="cbi-more" hidden>${x.depts.map((y) => `<div class="cbi-g"><div class="cbi-gh"><i class="lgd" style="background:${gcol((dept[y.name] || {}).group)}"></i>${esc(y.name)}<span>${y.n} 场</span></div>${(x.by_dept[y.name] || []).map(srcLine).join("")}</div>`).join("")}</div></div>`;
      }).join("") + (full.length > list.length ? `<button class="lk cb-more" id="cbMore">再看 ${full.length - list.length} 个</button>` : "") : ckEmpty("没有符合的议题");
      const more = $("#cbMore"); if (more) more.onclick = () => { showAll = true; drawIssues(); };
      $$(".cbi-row", box).forEach((r) => r.onclick = () => {
        const it = d.issues[+r.parentNode.dataset.i], more = r.nextElementSibling; more.hidden = !more.hidden;
        if (!more.hidden) { ckTrack("collab", "issue"); highlight(it.depts.map((y) => y.name)); } else highlight(null);
      });
      $$("[data-m]", box).forEach((x) => x.onclick = (ev) => { ev.stopPropagation(); ckTrack("collab", "open"); openMeetingModal(+x.dataset.m); });
    };
    drawIssues();
  }

  // ------------------------------------------------------------ 周报月报（2026-11-25 重做，docs/周报月报.md）
  // 一期一条（全公司版 / 研发市场销售版在报告里切换）；没有会议的期不生成；生成前告诉管理员要花大模型用量
  const REP = { cur: null, gen: false, genKind: "week" };
  const repRead = (() => { try { return new Set(JSON.parse(localStorage.getItem("tj.rep.read") || "[]")); } catch (e) { return new Set(); } })();
  const markRead = (id) => { repRead.add(id); try { localStorage.setItem("tj.rep.read", JSON.stringify([...repRead].slice(-300))); } catch (e) { /* 忽略 */ } };
  const dshort = (d) => (d || "").slice(5).replace("-", "/");
  async function renderReports() {
    app.innerHTML = `<div class="kb rep2"><aside class="col tree" id="repList"><div class="muted" style="padding:10px">加载中…</div></aside><section class="col preview" id="repView"></section></div>`;
    let r; try { r = await api("api/reports"); } catch (e) { $("#repList").textContent = e.message; return; }
    REP.list = r;
    const el = $("#repList");
    let h = r.can_generate ? `<button class="btn primary rep-genbtn" id="repGen">生成报告</button>
      <div class="rep-job" id="repJob">${r.job.running ? `<span class="dots"><i></i><i></i><i></i></span>${esc(r.job.detail)}` : r.job.error ? `<span class="bad">出错：${esc(r.job.error)}</span>` : "每周一、每月 1 号早上自动生成上一期"}</div>` : "";
    for (const [k, name] of [["week", "周报"], ["month", "月报"]]) {
      const items = r.items.filter((x) => x.kind === k);
      h += `<h4>${name}</h4>`;
      if (!items.length) h += `<div class="muted rep-none">还没有</div>`;
      for (const x of items) {
        const ids = Object.values(x.versions), on = ids.includes(REP.cur), unread = !ids.some((i) => repRead.has(i));
        h += `<div class="rep-item ${on ? "on" : ""}" data-id="${x.versions.all || x.versions.biz}">
          <div class="ri-t">${unread ? '<i class="ri-new"></i>' : ""}${esc(x.label)}</div>
          <div class="ri-m">${dshort(x.period_start)} ~ ${dshort(x.period_end)} · ${x.meetings} 场会</div></div>`;
      }
    }
    el.innerHTML = h;
    $$(".rep-item", el).forEach((n) => n.onclick = () => openReport(+n.dataset.id));
    const g = $("#repGen"); if (g) g.onclick = () => openGenerator();
    if (r.job.running) setTimeout(() => { if (S.view === "reports" && !REP.gen) refreshJob(); }, 4000);
    if (REP.gen) return openGenerator();
    const first = REP.cur && r.items.some((x) => Object.values(x.versions).includes(REP.cur)) ? REP.cur : (r.items[0] && (r.items[0].versions.all || r.items[0].versions.biz));
    if (first) openReport(first);
    else $("#repView").innerHTML = `<div class="empty-state"><div><div class="big">${GLYPH}</div>还没有报告。${r.can_generate ? "点左上角「生成报告」，或者等每周一早上自动生成。" : "每周一早上会自动生成上一周的周报。"}</div></div>`;
  }
  async function refreshJob() {
    let r; try { r = await api("api/reports"); } catch (e) { return; }
    const j = $("#repJob"); if (!j) return;
    if (r.job.running) { j.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>${esc(r.job.detail)}`; setTimeout(() => { if (S.view === "reports") refreshJob(); }, 4000); }
    else { REP.gen = false; renderReports(); if (r.job.error) toast(r.job.error, true); else toast("报告生成好了"); }
  }

  async function openGenerator() {
    REP.gen = true; REP.cur = null;
    $$(".rep-item").forEach((n) => n.classList.remove("on"));
    const el = $("#repView"); el.innerHTML = `<div class="empty-state muted">加载中…</div>`;
    let r; try { r = await api("api/reports/periods?kind=" + REP.genKind); } catch (e) { el.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    const est = (n) => Math.max(1, Math.round(n * 0.08 + 0.6));   // 粗估：每场会的抽取信息约 600～800 字，加上写报告
    el.innerHTML = `<div class="rep-doc"><div class="rep-kicker">生成报告</div><h1>选择要生成的一期</h1>
      <p class="muted">每次生成会调用一次大模型（两个版本各一次），按会议多少大约消耗几万 tokens，一两分钟生成完。没有会议的期不用生成。</p>
      <div class="subnav" id="gkind"><button data-k="week" class="${REP.genKind === "week" ? "on" : ""}">周报</button><button data-k="month" class="${REP.genKind === "month" ? "on" : ""}">月报</button></div>
      <div class="gp-list">${r.items.map((p, i) => `<div class="gp ${p.meetings ? "" : "off"}">
        <div class="gp-t"><b>${esc(p.label)}</b><span>${p.start} ~ ${p.end}</span></div>
        <div class="gp-m">${p.meetings ? `${p.meetings} 场会${p.extracted < p.meetings ? `<small>（${p.meetings - p.extracted} 场还没整理）</small>` : ""}` : "没有会议"}</div>
        <div class="gp-s">${p.report_id ? `已生成 · ${esc((p.report_at || "").slice(5, 16))}` : p.current ? "本期还没结束" : ""}</div>
        <div class="gp-a">${p.report_id ? `<button class="btn sm" data-open="${p.report_id}">查看</button>` : ""}${p.meetings ? `<button class="btn sm ${p.report_id ? "" : "primary"}" data-gen="${i}">${p.report_id ? "重新生成" : "生成"}<small>约 ${est(p.meetings)} 万 tokens</small></button>` : ""}</div></div>`).join("")}</div></div>`;
    $$("#gkind button").forEach((b) => b.onclick = () => { REP.genKind = b.dataset.k; openGenerator(); });
    $$("[data-open]", el).forEach((b) => b.onclick = () => { REP.gen = false; openReport(+b.dataset.open); });
    $$("[data-gen]", el).forEach((b) => b.onclick = async () => {
      const p = r.items[+b.dataset.gen];
      if (p.report_id && !(await ask(`重新生成「${p.label}」？`, "会覆盖原来的报告，并再消耗一次大模型用量。", "重新生成"))) return;
      try { await api("api/reports/generate", { method: "POST", json: { kind: REP.genKind, start: p.start, end: p.end } }); toast(`开始生成「${p.label}」，大约一两分钟`); REP.gen = false; renderReports().then(refreshJob); }
      catch (e) { toast(e.message, true); }
    });
  }

  async function openReport(id) {
    REP.cur = id; REP.gen = false;
    $$("#repList .rep-item").forEach((n) => { const it = REP.list.items.find((x) => Object.values(x.versions).includes(id)); n.classList.toggle("on", !!it && Object.values(it.versions).includes(+n.dataset.id)); });
    const el = $("#repView"); el.innerHTML = `<div class="empty-state muted">加载中…</div>`;
    let r; try { r = await api("api/reports/" + id); } catch (e) { el.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    markRead(id); $$("#repList .rep-item.on .ri-new").forEach((x) => x.remove());
    const st = r.stats || {}, n = r.now, pv = r.prev;
    const dl = (a, b) => { const d = a - b; return d === 0 ? `<span class="dlt">持平</span>` : `<span class="dlt ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.abs(d)}</span>`; };
    const kpi = (v, l, p) => `<div class="rk"><b>${v}</b><span>${l}${p != null ? dl(v, p) : ""}</span></div>`;
    // 出处：按出现顺序编号成 ¹ ² ³，文末列出引用的会议
    const order = [];
    let body = md(r.content || "").replace(/\s*\[M(\d+)\]/g, (m0, k) => { if (!r.refs[k]) return ""; let i = order.indexOf(k); if (i < 0) { order.push(k); i = order.length - 1; } return `<sup class="cite2" data-m="${k}" title="${esc(r.refs[k].date)} ${esc(r.refs[k].title)}">${i + 1}</sup>`; });
    const fmax = Math.max(1, ...Object.values(st.folders || {}));
    const ent = st.entities || {};
    const chips = (arr, type) => arr.map(([t, c]) => `<span class="cb-chip">${type ? shapeIcon(type) : ""}${esc(t)}<small>${c}</small></span>`).join("");
    const vers = Object.entries(r.versions || {});
    el.innerHTML = `<div class="rep-doc">
      <div class="rep-top"><div><div class="rep-kicker">${r.kind === "week" ? "周报" : "月报"} · ${r.period_start} ~ ${r.period_end}</div>
        <h1>${esc(r.label)}${r.kind === "week" ? "经营周报" : "经营月报"}</h1>
        <div class="muted rep-meta">${r.created_by === "自动" ? "自动生成" : "由 " + esc(r.created_by || "") + " 生成"} · ${esc((r.created_at || "").slice(0, 16))}</div></div>
        <div class="rep-act">${vers.length > 1 ? `<div class="subnav">${[["all", "全公司版"], ["biz", "研发市场销售版"]].filter(([k]) => r.versions[k]).map(([k, l]) => `<button data-v="${r.versions[k]}" class="${r.scope === k ? "on" : ""}">${l}</button>`).join("")}</div>` : ""}
          <a class="btn sm" href="api/reports/${r.id}/docx">导出 Word</a><button class="btn sm" id="repCopy">复制文字</button></div></div>
      <div class="rep-kpis">${kpi(n.meetings, "场会议", pv.meetings)}${kpi(n.decisions, "项决议", pv.decisions)}${kpi(n.risks, "条风险问题", pv.risks)}${r.scope === "all" ? kpi(n.depts, "个部门", pv.depts) : kpi(n.metrics, "个经营数字", pv.metrics)}
        <div class="rk-note">和上一期（${dshort(pv.start)} ~ ${dshort(pv.end)}）比</div></div>
      ${(st.meetings || 0) < n.meetings ? `<div class="flag warn rep-warn">这份报告生成时这一期只导入了 ${st.meetings || 0} 场会，后来又导入了 ${n.meetings - (st.meetings || 0)} 场，报告内容不全${REP.list.can_generate ? `　<a class="lk" id="repRegen">重新生成这一期</a>` : ""}</div>` : n.extracted < n.meetings ? `<div class="flag warn rep-warn">这一期有 ${n.meetings - n.extracted} 场会还没整理信息，报告里没有包含它们</div>` : ""}
      <div class="rep-grid"><article class="md rep-body2" id="repBody">${body}
        ${order.length ? `<h2 class="refs-h">引用的会议</h2><ol class="refs">${order.map((k) => `<li data-m="${k}"><span>${dshort(r.refs[k].date)}</span>${esc(r.refs[k].title)}</li>`).join("")}</ol>` : ""}
        <p class="muted rep-foot">经营数字来自会议发言，未经财务核实。点上标数字或下面的会议可以看原会议。</p></article>
      <aside class="rep-rail"><div class="rr-box" id="repToc"></div>
        ${r.scope === "all" && Object.keys(st.folders || {}).length ? `<div class="rr-box"><div class="rr-h">各部门会议</div>${Object.entries(st.folders).map(([k, v]) => `<div class="rr-bar"><span>${esc(k)}</span><i><b style="width:${v / fmax * 100}%"></b></i><em>${v}</em></div>`).join("")}</div>` : ""}
        ${(st.topics || []).length ? `<div class="rr-box"><div class="rr-h">热门话题</div><div class="cb-chips">${chips(st.topics.slice(0, 10), "话题")}</div></div>` : ""}
        ${["客户", "平台", "竞品", "产品"].filter((k) => (ent[k] || []).length).map((k) => `<div class="rr-box"><div class="rr-h">${k}</div><div class="cb-chips">${chips(ent[k].slice(0, 8), k)}</div></div>`).join("")}
      </aside></div></div>`;
    // 目录
    const hs = $$("#repBody h2:not(.refs-h)");
    $("#repToc").innerHTML = hs.length ? `<div class="rr-h">目录</div>` + hs.map((h, i) => { h.id = "rs" + i; return `<a data-t="rs${i}">${esc(h.textContent.replace(/^[一二三四五六七八九十]+、/, ""))}</a>`; }).join("") : "";
    $$("#repToc a").forEach((a) => a.onclick = () => document.getElementById(a.dataset.t).scrollIntoView({ behavior: "smooth", block: "start" }));
    $$("[data-v]", el).forEach((b) => b.onclick = () => openReport(+b.dataset.v));
    const rg = $("#repRegen"); if (rg) rg.onclick = async () => {
      if (!(await ask(`重新生成「${r.label}」？`, `会用现在已导入的 ${n.meetings} 场会重写这一期（两个版本都会更新），并再消耗一次大模型用量。`, "重新生成"))) return;
      try { await api("api/reports/generate", { method: "POST", json: { kind: r.kind, start: r.period_start, end: r.period_end } }); toast(`开始重新生成「${r.label}」，大约一两分钟`); renderReports().then(refreshJob); }
      catch (e) { toast(e.message, true); }
    };
    $$(".cite2, .refs li", el).forEach((c) => c.onclick = () => openMeetingModal(+c.dataset.m));
    $("#repCopy").onclick = async () => { try { await navigator.clipboard.writeText(`${r.label}${r.kind === "week" ? "经营周报" : "经营月报"}（${r.period_start} ~ ${r.period_end}）\n\n` + (r.content || "").replace(/\s*\[M\d+\]/g, "")); toast("已复制，可以直接粘贴到飞书"); } catch (e) { toast("复制失败，请用导出 Word", true); } };
  }

  // ------------------------------------------------------------ 管理
  let pollTimer = null;
  function renderAdmin() {
    clearTimeout(pollTimer);
    const tabs = [["import", "导入听记"], ["members", "人员权限"], ["model", "模型与检索"], ["materials", "会议材料"], ["synonyms", "同义词"], ["terms", "关键词"], ["asks", "提问记录"], ["audit", "操作记录"]];
    api("api/admin/usage").then((u) => { const b = $("#useBanner"); if (b && (u.over || u.near)) { b.hidden = false; b.innerHTML = `大模型用量${u.over ? "已超出" : "快到"}本月额度（${fmtTok(u.total_in + u.total_out)} / ${fmtTok(u.budget_tokens)}），在「模型与检索」里查看。`; } }).catch(() => {});
    app.innerHTML = `<div class="admin"><div class="admin-inner"><div id="useBanner" class="notice warn" hidden></div><div class="subnav">${tabs.map(([k, n]) => `<button data-k="${k}" class="${S.adminTab === k ? "on" : ""}">${n}</button>`).join("")}</div><div id="adm"></div></div></div>`;
    $$(".subnav button").forEach((b) => b.onclick = () => { S.adminTab = b.dataset.k; renderAdmin(); });
    ({ import: admImport, members: admMembers, model: admModel, materials: admMats, synonyms: admSyn, terms: admTerms, asks: admAsks, audit: admAudit })[S.adminTab]();
  }

  async function admImport() {
    const el = $("#adm");
    el.innerHTML = `<div class="card"><h3>上传听记 Excel</h3>
      <p class="desc">从钉钉 AI听记导出的 Excel（工作表「听记汇总」）。每次传新的就行，重复的会按听记链接自动跳过；只收 2026-08-14 以后、名单内主体的听记。<br>8月14日以前的历史：直接传以前手工整理的<b>文件夹压缩包（.zip）</b>，或者我生成的「历史听记包」（.json.gz），文件夹归属原样保留。大压缩包上传要几分钟，别关页面。</p>
      <label class="drop" id="drop"><input type="file" id="file" accept=".xlsx,.zip,.gz,.json" hidden><div style="font-size:28px">📤</div><div>点击选择文件，或把 Excel 拖到这里</div></label></div>
      <div class="card"><h3>导入记录</h3><div id="batches" class="muted">加载中…</div></div>`;
    const drop = $("#drop"), file = $("#file");
    file.onchange = () => file.files[0] && upload(file.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); e.dataTransfer.files[0] && upload(e.dataTransfer.files[0]); };
    await loadBatches();
  }
  async function upload(f) {
    const fd = new FormData(); fd.append("file", f);
    const drop = $("#drop"); const mb = (f.size / 1048576).toFixed(1);
    // 用 XHR 才能看到上传进度（大压缩包要几分钟）
    await new Promise((done) => {
      const x = new XMLHttpRequest(); x.open("POST", "api/imports");
      x.upload.onprogress = (e) => { if (e.lengthComputable && drop) drop.innerHTML = `<div style="font-size:28px">⏫</div><div>正在上传 ${esc(f.name)}（${mb}MB）… ${Math.round(e.loaded / e.total * 100)}%</div><div class="progress" style="max-width:360px;margin:8px auto 0"><div style="width:${e.loaded / e.total * 100}%"></div></div>`; };
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch { /* */ }
        if (x.status >= 200 && x.status < 300) toast("上传完成，开始导入"); else toast(d.error || `上传失败（${x.status}）`, true); done(); };
      x.onerror = () => { toast("上传中断了，请检查网络后重试", true); done(); };
      x.send(fd);
    });
    admImport();
  }
  const STAT = [["new", "新增"], ["merged", "合并重复"], ["dup_existing", "以前导过"], ["dup_in_file", "表内重复"], ["empty", "空记录"], ["truncated", "原文被截断"],
    ["pending", "待确认"], ["no_date", "日期不详"], ["after_start", "8月14日以后（以Excel为准）"], ["before_start", "8月14日以前"], ["other_org", "名单外主体"], ["no_title", "无标题/时间的行"]];
  async function loadBatches() {
    clearTimeout(pollTimer);
    const el = $("#batches"); if (!el) return;
    let r; try { r = await api("api/imports"); } catch (e) { el.textContent = e.message; return; }
    if (!r.items.length) { el.innerHTML = "还没有导入过"; return; }
    el.innerHTML = `<table class="grid"><tr><th style="width:150px">时间</th><th>文件</th><th>结果</th></tr>${r.items.map((b) => {
      let res = "";
      if (b.status === "running") {
        const p = b.progress || {}; const pct = p.total ? Math.round(p.done / p.total * 100) : 5;
        res = `<div>${esc(p.step || "准备")} ${p.total ? `${p.done}/${p.total}` : ""}</div><div class="progress"><div style="width:${pct}%"></div></div>`;
      } else if (b.status === "failed") res = `<span class="tag bad">失败</span> ${esc(b.error || "")}`;
      else {
        const s = b.stats || {};
        res = `<div class="stats">${STAT.filter(([k]) => s[k]).map(([k, n]) => `<span>${n} <b>${s[k]}</b></span>`).join("")}</div>`
          + (s.skipped_orgs && Object.keys(s.skipped_orgs).length ? `<div class="muted" style="font-size:12px">名单外：${esc(Object.entries(s.skipped_orgs).map(([o, n]) => `${o} ${n}`).join("、"))}</div>` : "")
          + `<div class="muted" style="font-size:12px">${s.history ? "历史文件夹：按你手工分的文件夹归类" : s.llm ? "已用大模型分类" : "只用规则分类（还没配大模型）"}${s.empty ? ` · <a href="#" data-empty="${b.id}">看空记录</a>` : ""}</div>`;
      }
      return `<tr><td>${esc(b.created_at)}<div class="muted">${esc(b.uploaded_by || "")}</div></td><td>${esc(b.filename)}</td><td>${res}</td></tr>`;
    }).join("")}</table>`;
    $$("[data-empty]", el).forEach((a) => a.onclick = async (e) => {
      e.preventDefault();
      const x = await api(`api/imports/${a.dataset.empty}/empty`);
      const m = $("#modal");
      m.innerHTML = `<div class="box" style="width:min(640px,94vw)"><h3>空记录（${x.items.length} 场，摘要和原文都几乎为空，不进会议档案）</h3><div style="max-height:55vh;overflow:auto;font-size:13px">${x.items.map((i) => `<div style="padding:4px 0;border-bottom:1px solid var(--line)">${esc(i.start_time)} · ${esc(i.creator || "")} · ${esc(i.title)}</div>`).join("")}</div><div class="acts"><button class="btn" data-a="0">关闭</button></div></div>`;
      m.hidden = false; m.onclick = (ev) => { if (ev.target.dataset.a !== undefined || ev.target === m) m.hidden = true; };
    });
    if (r.items.some((b) => b.status === "running")) pollTimer = setTimeout(loadBatches, 2000);
  }

  // 中台传过来的业务部门是英文代号，这里换成中文（和中台 server/src/depts.ts 的 BIZ_DEPTS 一致）
  const ZT_DEPT = { market: "市场", rd: "研发", sales: "销售", design: "设计", it: "行政", management: "企管", board: "董事局", company: "公司级" };
  async function admMembers() {
    const el = $("#adm");
    el.innerHTML = `<div class="card"><h3>人员权限</h3>
      <p class="desc">谁能打开这个应用，在<b>企业中台</b>里设置（应用的可见范围：董事局 + 你指定的部门负责人）。打开以后能看什么按下面的规则：<br>
      · 中台「组织」里映射为<b>董事局</b>的人：全部可见<br>· 其他人：只看「研发市场销售」<br>· 需要例外时，在这里单独改。名单里只有<b>打开过</b>本应用的人，还没打开过的同事要等他第一次打开后才会出现。</p><div id="mem" class="muted">加载中…</div></div>
      <div class="card"><h3>会议原文谁能看</h3><p class="desc">会议原文（逐字稿）里常有对同事的评价、气话和私事，被不该看的人看到可能伤害员工。看不到原文的人：会议里只有摘要和待办，导出 Word 不带原文，搜索不搜原文，提问也不用原文（只用摘要和会议材料）。驾驶舱、周报月报本来就只用整理后的结论，不受影响。</p>
      <div id="trScope" class="muted">加载中…</div></div>`;
    api("api/admin/transcript-scope").then((r) => {
      const box = $("#trScope");
      const draw = (cur) => { box.innerHTML = Object.entries(r.options).map(([k, n]) => `<label class="radio"><input type="radio" name="trs" value="${k}" ${cur === k ? "checked" : ""}> ${n}${k === "admin" ? "（默认）" : ""}</label>`).join(""); 
        $$("input[name=trs]", box).forEach((i) => i.onchange = async () => { try { const x = await api("api/admin/transcript-scope", { method: "PUT", json: { scope: i.value } }); draw(x.scope); toast("已保存：原文" + r.options[x.scope] + "能看"); } catch (e) { toast(e.message, true); } }); };
      draw(r.scope);
    }).catch((e) => { $("#trScope").textContent = e.message; });
    const draw = (r) => {
      $("#mem").innerHTML = `<table class="grid"><tr><th>姓名</th><th>中台部门</th><th>现在能看</th><th>单独设置</th><th>最近打开</th></tr>${r.items.map((m) => `<tr>
        <td>${esc(m.name)}${m.user_id === S.me.id ? ` <span class="tag">我</span>` : ""}</td><td>${esc(ZT_DEPT[m.dept] || m.dept || "—")}</td>
        <td>${esc(m.effective_label)}</td>
        <td><select class="role" data-uid="${esc(m.user_id)}"><option value="">按部门自动</option>${Object.entries(r.roles).map(([k, n]) => `<option value="${k}" ${m.role === k ? "selected" : ""}>${n}</option>`).join("")}</select></td>
        <td class="muted">${esc(m.last_seen || "")}</td></tr>`).join("")}</table>`;
      $$("select.role").forEach((s) => s.onchange = async () => {
        try { draw(await api("api/admin/members/" + encodeURIComponent(s.dataset.uid), { method: "PUT", json: { role: s.value } })); toast("已保存"); }
        catch (e) { toast(e.message, true); admMembers(); }
      });
    };
    try { draw(await api("api/admin/members")); } catch (e) { $("#mem").textContent = e.message; }
  }

  async function admModel() {
    const el = $("#adm");
    let r; try { r = await api("api/admin/settings"); } catch (e) { el.textContent = e.message; return; }
    const L = r.llm;
    el.innerHTML = `<div class="card"><h3>大模型</h3>
      <p class="desc">本应用单独接大模型（兼容 OpenAI 接口），用来给会议分类，后面的提问、周报月报也用它。密钥只存在本应用的数据库里，页面上不会再显示完整密钥。</p>
      <div class="form-row"><label>接口地址</label><input id="mUrl" value="${esc(L.llm_base_url)}" placeholder="例如 https://api.jiceapi.com/v1"></div>
      <div class="form-row"><label>模型</label><input id="mModel" value="${esc(L.llm_model)}" placeholder="例如 deepseek-v4-flash"></div>
      <div class="form-row"><label>密钥</label><input id="mKey" type="password" placeholder="${L.has_key ? "已填写（" + esc(L.key_hint) + "），留空表示不修改" : "sk-…"}"></div>
      <div class="form-row"><label>分类用的模型</label><input id="mCls" value="${esc(L.llm_model_classify)}" placeholder="留空 = 和上面一样"></div>
      <div class="form-row"><label>备用模型</label><input id="mBak" value="${esc(L.llm_model_backup || "")}" placeholder="留空 = 自动从这个接口能用的模型里挑（推荐）"></div>
      <div class="form-row"><label>正在使用</label><div id="mActive" style="align-self:center"></div></div>
      <div class="form-row"><label></label><div class="muted" style="font-size:13px">上面的模型暂时没资源或下架时，自动换成备用模型接着跑，半小时后再试回原来的。</div></div>
      <div class="form-row"><label></label><div style="display:flex;gap:8px"><button class="btn primary" id="mSave">保存</button><button class="btn" id="mTest">测试连接</button><span id="mRes" class="muted" style="align-self:center"></span></div></div></div>
      <div class="card"><h3>本地向量模型（检索用）</h3>
      <p class="desc">在服务器上把会议内容转成向量，提问时按意思找相关段落，内容不出服务器。第一次启动会自动下载模型（约 100MB），然后在后台把所有会议过一遍，大约要几十分钟；期间提问照常能用（先只用关键词）。</p>
      <div id="embState" class="muted">加载中…</div></div>
      <div class="card"><h3>大模型用量</h3><p class="desc">按月统计分类、抽取、提问、写报告消耗的字数（tokens）。设个每月额度，超过 80% 会在这里和管理页顶部提醒。价格填了就能估算花费（按你中转站的价格，每百万 tokens 多少元）。</p>
      <div id="useBox" class="muted">加载中…</div></div>
      <div class="card"><h3>驾驶舱使用情况（近 30 天）</h3><p class="desc">驾驶舱每张卡片被点开、追问了多少次（只记次数，不记是谁）。长期没人点的卡片说明没用，可以改掉或换成别的。</p>
      <div id="ckUse" class="muted">加载中…</div></div>
      <div class="card"><h3>会议信息抽取</h3>
      <p class="desc">用大模型从每场会的摘要里整理出<b>决议、风险问题、关键数字、客户 / 平台 / 产品 / 竞品 / 项目 / 区域、话题</b>，周报月报和可视化都靠它。新导入的会议会自动抽；第一次全部抽一遍大约一两个小时，会消耗大模型用量。</p>
      <div id="exState" class="muted" style="margin-bottom:10px">加载中…</div>
      <button class="btn primary" id="exGo">补全抽取</button> <button class="btn" id="exRedo">全部重抽</button></div>
      <div class="card"><h3>子公司的会是否也放进「研发市场销售」</h3>
      <p class="desc">默认子公司的会都<b>不放</b>进「研发市场销售」（部门负责人看不到）。以后如果想让某个子公司的业务会也给负责人看，在这里勾上，再点“开始重新分类”。</p>
      <div class="checks">${r.subs.map((s) => `<label><input type="checkbox" name="bs" value="${s}" ${r.biz_subs.includes(s) ? "checked" : ""}>${s}</label>`).join("")}</div>
      <button class="btn primary" id="bsSave">保存</button></div>
      <div class="card"><h3>重新分类</h3>
      <p class="desc">按现在的规则和大模型，把所有会议重新分一遍（手动调整过的不动）。配好大模型以后、或者改了上面的设置以后用。</p>
      <div id="rcState" class="muted" style="margin-bottom:10px"></div><button class="btn primary" id="rcGo">开始重新分类</button></div>`;
    const showActive = (L) => {
      const el = $("#mActive"); if (!el) return false;
      el.innerHTML = L.switched
        ? `<b style="color:#b45309">${esc(L.active)}</b> <span class="muted">（${esc(L.switched.from)} 暂时没资源，${esc(L.switched.since)} 起自动改用）</span>`
        : `<b>${esc(L.active || "未配置")}</b>${L.last_used ? ` <span class="muted">· 最近一次调用 ${esc(L.last_used)}</span>` : ""}`;
      return true;
    };
    showActive(L);
    const actTimer = setInterval(async () => {   // 每 30 秒刷新一次，离开这一页就停
      if (!$("#mActive")) return clearInterval(actTimer);
      try { showActive((await api("api/admin/settings")).llm); } catch (e) { /* 忽略 */ }
    }, 30000);
    $("#mSave").onclick = async () => {
      try { await api("api/admin/settings", { method: "PUT", json: { llm: { llm_base_url: $("#mUrl").value, llm_model: $("#mModel").value, llm_api_key: $("#mKey").value, llm_model_classify: $("#mCls").value, llm_model_backup: $("#mBak").value } } }); toast("已保存"); admModel(); }
      catch (e) { toast(e.message, true); }
    };
    $("#mTest").onclick = async () => {
      $("#mRes").textContent = "测试中…";
      try { const t = await api("api/admin/llm-test", { method: "POST" }); $("#mRes").textContent = t.ok ? (t.switched ? `上面的模型现在用不了，已自动改用 ${t.model}，连接成功（${t.seconds} 秒）` : `连接成功（${t.seconds} 秒）：${t.reply}`) : t.error; }
      catch (e) { $("#mRes").textContent = e.message; }
      try { showActive((await api("api/admin/settings")).llm); } catch (e) { /* 忽略 */ }
    };
    $("#bsSave").onclick = async () => {
      try { await api("api/admin/settings", { method: "PUT", json: { biz_subs: $$('input[name="bs"]:checked').map((c) => c.value) } }); toast("已保存，点“开始重新分类”后对已有会议生效"); }
      catch (e) { toast(e.message, true); }
    };
    $("#rcGo").onclick = async () => {
      if (!(await ask("重新分类", "会把所有没手动调整过的会议重新分一遍，大模型分类大约每场 1～3 秒。期间可以正常使用。", "开始"))) return;
      try { const x = await api("api/admin/reclassify", { method: "POST" }); toast(`开始重新分类 ${x.total} 场`); pollRc(); }
      catch (e) { toast(e.message, true); }
    };
    showRc(r.reclassify);
    if (r.reclassify && r.reclassify.running) pollRc();
    pollEmb();
    pollEx();
    loadUsage();
    const exGo = async (redo) => {
      if (redo && !(await ask("全部重抽", "会把所有会议重新抽一遍，覆盖原来的结果，耗时较长、会消耗大模型用量。", "开始"))) return;
      try { const x = await api("api/admin/extract", { method: "POST", json: { redo } }); toast(`开始抽取 ${x.total} 场`); pollEx(); } catch (e) { toast(e.message, true); }
    };
    $("#exGo").onclick = () => exGo(false); $("#exRedo").onclick = () => exGo(true);
  }
  const fmtTok = (n) => n >= 1e8 ? (n / 1e8).toFixed(2) + " 亿" : n >= 1e4 ? (n / 1e4).toFixed(1) + " 万" : String(n);
  const CK_NAMES = { collab: "部门协作", cockpit: "驾驶舱", attention: "需要关注", momentum: "热度变化", decisions: "定下来的事", numbers: "会上提到的数字", pulse: "部门动态", rhythm: "会议节奏" };
  const CK_ACTS = { view: "打开", period: "切换时间", folder: "选部门", open: "点开会议", ask: "追问", expand: "展开原会议", drill: "点部门下钻", pair: "看部门对", dept: "看部门", issue: "展开议题", filter: "筛选" };
  async function loadCkUse() {
    const el = $("#ckUse"); if (!el) return;
    let r; try { r = await api("api/admin/cockpit-usage"); } catch (e) { el.textContent = e.message; return; }
    el.innerHTML = r.items.length ? `<table class="grid"><tr><th>卡片</th><th>动作</th><th>次数</th></tr>${r.items.map((x) => `<tr><td>${esc(CK_NAMES[x.card] || x.card)}</td><td>${esc(CK_ACTS[x.action] || x.action)}</td><td>${x.n}</td></tr>`).join("")}</table>` : "还没有记录";
  }
  async function loadUsage() {
    loadCkUse();
    const el = $("#useBox"); if (!el) return;
    let u; try { u = await api("api/admin/usage"); } catch (e) { el.textContent = e.message; return; }
    const tot = u.total_in + u.total_out, pct = u.budget_tokens ? Math.min(100, tot / u.budget_tokens * 100) : 0;
    el.innerHTML = `<div style="display:flex;gap:28px;flex-wrap:wrap;margin-bottom:10px;color:var(--text)"><div><div class="muted" style="font-size:12px">${u.month} 合计</div><div style="font-size:24px;font-weight:600">${fmtTok(tot)}</div><div class="muted" style="font-size:12px">输入 ${fmtTok(u.total_in)} · 输出 ${fmtTok(u.total_out)}</div></div>
      ${u.cost != null ? `<div><div class="muted" style="font-size:12px">估算花费</div><div style="font-size:24px;font-weight:600">¥${u.cost.toFixed(2)}</div></div>` : ""}
      ${u.budget_tokens ? `<div style="flex:1;min-width:200px"><div class="muted" style="font-size:12px">每月额度 ${fmtTok(u.budget_tokens)}${u.over ? ' · <span class="tag bad">已超出</span>' : u.near ? ' · <span class="tag warn">快用完了</span>' : ""}</div><div class="progress" style="height:8px"><div style="width:${pct}%;${u.over ? "background:var(--bad)" : ""}"></div></div></div>` : ""}</div>
      <table class="grid" style="margin-bottom:12px"><tr><th>用途</th><th>次数</th><th>输入</th><th>输出</th></tr>${u.by_task.map((t) => `<tr><td>${esc(t.task)}</td><td>${t.calls}</td><td>${fmtTok(t.in)}</td><td>${fmtTok(t.out)}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">本月还没有用量</td></tr>'}</table>
      <div class="form-row"><label>每月额度（万 tokens）</label><input id="ubud" type="number" min="0" value="${u.budget_tokens ? u.budget_tokens / 1e4 : ""}" placeholder="不填 = 不提醒"></div>
      <div class="form-row"><label>输入价格（元/百万）</label><input id="upin" type="number" min="0" step="0.01" value="${u.price_in || ""}" placeholder="选填"></div>
      <div class="form-row"><label>输出价格（元/百万）</label><input id="upout" type="number" min="0" step="0.01" value="${u.price_out || ""}" placeholder="选填"></div>
      <div class="form-row"><label></label><div><button class="btn primary" id="usave">保存</button></div></div>`;
    $("#usave").onclick = async () => {
      try { await api("api/admin/usage", { method: "PUT", json: { budget_tokens: (+$("#ubud").value || 0) * 1e4, price_in: +$("#upin").value || 0, price_out: +$("#upout").value || 0 } }); toast("已保存"); loadUsage(); }
      catch (e) { toast(e.message, true); }
    };
  }
  async function admSyn() {
    const el = $("#adm");
    let r; try { r = await api("api/admin/synonyms"); } catch (e) { el.textContent = e.message; return; }
    const rows = r.items.map((x) => ({ ...x }));
    const draw = () => {
      el.innerHTML = `<div class="card"><h3>同义词表</h3><p class="desc">语音识别经常把专有名词听错，比如“均瑶健康”听成“君瑶健康”、“盒马”听成“河马”。在这里登记以后，<b>搜索和提问时任何一种写法都能找到</b>，图谱和报告里也会统一成标准写法。<br>初始表是从你现有的会议文字里统计出来的；黄色那行拿不准，请你确认。</p>
        <table class="grid syn"><tr><th style="width:150px">标准写法</th><th>其他写法（逗号分隔）</th><th style="width:240px">备注</th><th style="width:60px">启用</th><th style="width:40px"></th></tr>
        ${rows.map((x, i) => `<tr class="${/不确定/.test(x.note || "") ? "pend" : ""}"><td><input data-i="${i}" data-k="canonical" value="${esc(x.canonical)}"></td><td><input data-i="${i}" data-k="variants" value="${esc(x.variants || "")}"></td><td><input data-i="${i}" data-k="note" value="${esc(x.note || "")}"></td><td style="text-align:center"><input type="checkbox" data-i="${i}" data-k="enabled" ${x.enabled ? "checked" : ""}></td><td><button class="btn sm" data-del="${i}" title="删除">×</button></td></tr>`).join("")}</table>
        <div style="margin-top:12px;display:flex;gap:8px"><button class="btn" id="synAdd">+ 加一行</button><button class="btn primary" id="synSave">保存</button></div></div>`;
      $$(".syn input").forEach((inp) => inp.oninput = inp.onchange = () => { const x = rows[+inp.dataset.i]; x[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value; });
      $$("[data-del]").forEach((b) => b.onclick = () => { rows.splice(+b.dataset.del, 1); draw(); });
      $("#synAdd").onclick = () => { rows.push({ canonical: "", variants: "", note: "", enabled: 1 }); draw(); };
      $("#synSave").onclick = async () => { try { await api("api/admin/synonyms", { method: "PUT", json: { items: rows } }); toast("已保存，搜索和提问马上生效"); admSyn(); } catch (e) { toast(e.message, true); } };
    };
    draw();
  }
  // 管理 → 会议材料：上传 PDF、核对挂到哪场会、删除
  const MAT = { status: "", timer: null };
  async function admMats() {
    clearTimeout(MAT.timer);
    const el = $("#adm");
    if (!$("#matUp")) el.innerHTML = `<div class="card"><h3>上传会议材料（PDF）</h3>
      <p class="desc">会议的汇报材料（PPT 请先另存为 PDF），可以一次选多个，单个最大 200MB。上传后后台逐页读文字，图片页会自动识别里面的字（在服务器本地识别，不花大模型用量），然后按文件名里的日期和内容建议挂到哪场会。<br>
      <b>核对后才算数</b>：确认前只有你和董事局能看到；确认后，挂在会议下的材料跟着那场会的权限走，没挂会议的按所在文件夹的权限。文件名里带上日期（如 11-19）匹配会更准。</p>
      <label class="drop" id="matDrop"><input type="file" id="matUp" accept=".pdf,application/pdf" multiple hidden><div>点击选择 PDF，或拖到这里（可多选）</div></label><div id="matProg" class="muted" style="margin-top:8px"></div></div>
      <div class="card"><div id="matBody" class="muted">加载中…</div></div>`;
    const up = $("#matUp"), drop = $("#matDrop");
    up.onchange = () => up.files.length && matUpload([...up.files]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); const fs = [...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name)); if (fs.length) matUpload(fs); };
    let r; try { r = await api("api/admin/materials?status=" + MAT.status); } catch (e) { $("#matBody").textContent = e.message; return; }
    const c = r.counts;
    const tabs = [["", `全部 ${c.n}`], ["review", `待核对 ${c.review}`], ["processing", `读取中 ${c.processing}`], ["failed", `失败 ${c.failed}`]];
    const sel = new Set();
    const body = $("#matBody");
    body.innerHTML = `<div class="mat-bar"><div class="subnav">${tabs.map(([k, n]) => `<button data-s="${k}" class="${MAT.status === k ? "on" : ""}">${n}</button>`).join("")}</div>
      <span class="muted">共占用 ${fmtSize(c.bytes || 0)}${r.state.running ? ` · 正在读取：${esc(r.state.current || "")}` : ""}${r.state.ocr === false ? " · <span class='warn'>图片识别没装好，只读了文字层</span>" : ""}</span>
      <button class="btn sm primary" id="matConfirm" disabled>确认所选</button></div>
      ${r.items.length ? `<div class="mat-rows">${r.items.map((x) => {
        const sug = (x.suggestions || []).filter((g) => g.id !== (x.meeting && x.meeting.id));
        const st = x.status === "ok" ? "" : x.status === "failed" ? `<span class="tag bad">读取失败</span>` : `<span class="tag warn">读取中 ${x.progress || 0}/${x.pages || "?"}</span>`;
        return `<div class="mr" data-id="${x.id}">
          <div class="mr-top">${x.status === "ok" && x.match_status === "pending" ? `<input type="checkbox" class="mchk" data-id="${x.id}">` : `<span style="width:16px"></span>`}
            <a class="mr-f lk" data-view="${x.id}">${esc(x.filename)}</a>
            <span class="muted">${x.pages || 0} 页 · ${fmtSize(x.size || 0)}${x.ocr_pages ? ` · ${x.ocr_pages} 页做了图片识别` : ""} · ${esc((x.created_at || "").slice(5, 16))}</span>
            ${st}${x.match_status === "confirmed" ? `<span class="tag ok">已确认</span>` : x.status === "ok" ? `<span class="tag warn">待核对</span>` : ""}${x.sensitive ? `<span class="tag bad">敏感</span>` : ""}</div>
          ${x.error ? `<div class="bad" style="font-size:12.5px;margin:4px 0 0 26px">${esc(x.error)}</div>` : ""}
          <div class="mr-where">${x.meeting ? `挂在会议：<b>${esc(x.meeting.date)} ${esc(x.meeting.title)}</b>` : `没挂会议，放在文件夹：<b>${esc(x.folder || "—")}</b>`}</div>
          ${x.status === "ok" ? `<div class="mr-act">
            ${sug.length ? `<select class="mr-sug"><option value="">换成建议的会…</option>${sug.map((g) => `<option value="${g.id}">${esc(g.date)} ${esc(g.title)}（${Math.round(g.score * 100)}）</option>`).join("")}</select>` : ""}
            <input class="mr-q" placeholder="按会议标题搜，挂到别的会"><span class="mr-res"></span>
            <select class="mr-fold"><option value="">不挂会议，放进文件夹…</option>${["研发市场销售", "人事", "财务", "IT", "董秘办", "每日博士", "大健康", "均瑶云商", "均瑶润盈", "衢州食品", "均瑶宜昌", "泛缘"].map((f) => `<option>${f}</option>`).join("")}</select>
            <label class="mr-s"><input type="checkbox" class="mr-sens" ${x.sensitive ? "checked" : ""}>敏感</label>
            ${x.match_status === "pending" ? `<button class="btn sm primary mr-ok">确认</button>` : `<button class="btn sm mr-un">改回待核对</button>`}
            <button class="btn sm mr-del">删除</button></div>` : `<div class="mr-act">${x.status === "failed" ? `<button class="btn sm mr-retry">重新读取</button>` : ""}<button class="btn sm mr-del">删除</button></div>`}</div>`;
      }).join("")}</div>` : `<div class="muted" style="padding:14px 0">没有材料</div>`}`;
    $$(".mat-bar [data-s]", body).forEach((b) => b.onclick = () => { MAT.status = b.dataset.s; admMats(); });
    const syncSel = () => { const b = $("#matConfirm"); b.disabled = !sel.size; b.textContent = sel.size ? `确认所选 ${sel.size} 份` : "确认所选"; };
    $$(".mchk", body).forEach((c) => c.onchange = () => { c.checked ? sel.add(+c.dataset.id) : sel.delete(+c.dataset.id); syncSel(); });
    $("#matConfirm").onclick = async () => { try { await api("api/materials/confirm", { method: "POST", json: { ids: [...sel] } }); toast(`已确认 ${sel.size} 份`); admMats(); } catch (e) { toast(e.message, true); } };
    const put = async (id, json, msg) => { try { await api("api/materials/" + id, { method: "PUT", json }); if (msg) toast(msg); admMats(); } catch (e) { toast(e.message, true); } };
    $$(".mr", body).forEach((row) => {
      const id = +row.dataset.id, q = (k) => $(k, row);
      const v = q("[data-view]"); if (v) v.onclick = () => openMaterial(id);
      if (q(".mr-sug")) q(".mr-sug").onchange = (e) => e.target.value && put(id, { meeting_id: +e.target.value }, "已改挂");
      if (q(".mr-fold")) q(".mr-fold").onchange = (e) => e.target.value && put(id, { meeting_id: null, folder: e.target.value }, "已放进 " + e.target.value);
      if (q(".mr-sens")) q(".mr-sens").onchange = (e) => put(id, { sensitive: e.target.checked });
      if (q(".mr-ok")) q(".mr-ok").onclick = () => put(id, { confirm: true }, "已确认");
      if (q(".mr-un")) q(".mr-un").onclick = () => put(id, { unconfirm: true }, "已改回待核对");
      if (q(".mr-retry")) q(".mr-retry").onclick = () => put(id, { retry: true }, "重新读取");
      q(".mr-del").onclick = async () => { if (await ask("删除这份材料？", "原文件和读出来的文字都会删掉，不能恢复。", "删除")) put(id, { delete: true }, "已删除"); };
      const inp = q(".mr-q");
      if (inp) { let t = null; inp.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
        const res = q(".mr-res"); if (!inp.value.trim()) { res.innerHTML = ""; return; }
        const r2 = await api("api/materials/meetings?q=" + encodeURIComponent(inp.value.trim())).catch(() => ({ items: [] }));
        res.innerHTML = r2.items.length ? `<div class="mr-pick">${r2.items.map((g) => `<div data-g="${g.id}">${esc(g.date)} ${esc(g.title)}</div>`).join("")}</div>` : `<span class="muted">没找到</span>`;
        $$("[data-g]", res).forEach((d) => d.onclick = () => put(id, { meeting_id: +d.dataset.g }, "已改挂"));
      }, 300); }; }
    });
    if (c.processing) MAT.timer = setTimeout(() => { if (S.view === "admin" && S.adminTab === "materials") admMats(); }, 5000);
  }
  async function matUpload(files) {
    const prog = $("#matProg");
    const fd = new FormData(); files.forEach((f) => fd.append("file", f));
    const total = files.reduce((n, f) => n + f.size, 0);
    prog.textContent = `上传中… 0 / ${fmtSize(total)}`;
    try {
      const r = await new Promise((res, rej) => {
        const x = new XMLHttpRequest(); x.open("POST", "api/materials/upload");
        x.upload.onprogress = (e) => { prog.textContent = `上传中… ${Math.round(e.loaded / e.total * 100)}%（${fmtSize(e.loaded)} / ${fmtSize(e.total)}）`; };
        x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { /* 忽略 */ } x.status < 300 ? res(d) : rej(new Error(d.detail || d.error || "上传失败")); };
        x.onerror = () => rej(new Error("网络出错，上传失败")); x.send(fd);
      });
      const items = r.items || [];
      const okN = items.filter((i) => i.id && !i.duplicate).length, dup = items.filter((i) => i.duplicate).length, bad = items.filter((i) => i.error);
      prog.innerHTML = `上传好了：新增 ${okN} 份${dup ? `，${dup} 份以前传过已跳过` : ""}${bad.length ? `，<span class="bad">${bad.length} 份没收：${bad.map((b) => esc(b.filename + "（" + b.error + "）")).join("；")}</span>` : ""}。后台正在逐页读取，读完会出现在“待核对”。`;
      $("#matUp").value = ""; MAT.status = ""; admMats();
    } catch (e) { prog.innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
  }

  async function admTerms() {
    const el = $("#adm");
    let r; try { r = await api("api/admin/terms"); } catch (e) { el.textContent = e.message; return; }
    const act = (x) => x.action === "hide" ? `<span class="tag">不显示</span>` : `<span class="tag biz">改成 ${esc(x.target)}</span>`;
    el.innerHTML = `<div class="card"><h3>关键词修正</h3><p class="desc">会议里的客户、产品、竞品等是大模型自动抽出来的，偶尔会分错类别，或者抽出“经销商”“全国”这种太笼统的词。<br>在<b>洞察 → 知识图谱</b>里点一个词，就能改类别、并到另一个词或不显示；改过的都列在这里，可以撤销。只影响图谱、驾驶舱和周报月报的显示，不改会议本身。<br>另外：和部门、子公司同名的词（如 每日博士）自动只当部门显示；面试和私人内容（子女教育讲座等）的会不进洞察，人事的其他会照常算。</p>
      <div class="tf-row" style="margin:6px 0 12px"><input id="tnName" placeholder="关键词，如 经销商" style="width:180px"><select id="tnAct"><option value="hide">不显示</option>${r.types.map((t) => `<option value="type:${t}">改成 ${t}</option>`).join("")}</select><button class="btn sm" id="tnAdd">添加</button></div>
      ${r.items.length ? `<table class="grid"><tr><th style="width:160px">关键词</th><th style="width:130px">处理</th><th>原来抽成</th><th style="width:150px">备注</th><th style="width:70px"></th></tr>
      ${r.items.map((x) => `<tr><td>${esc(x.name)}</td><td>${act(x)}</td><td class="muted">${esc(x.original)}</td><td class="muted">${esc(x.note || "")}</td><td><button class="btn sm" data-clr="${esc(x.name)}">撤销</button></td></tr>`).join("")}</table>` : `<div class="muted">还没有修正过</div>`}</div>`;
    const post = async (json, msg) => { try { await api("api/admin/terms", { method: "POST", json }); toast(msg); admTerms(); } catch (e) { toast(e.message, true); } };
    $$("[data-clr]", el).forEach((b) => b.onclick = () => post({ name: b.dataset.clr, action: "clear" }, "已撤销"));
    $("#tnAdd").onclick = () => { const name = $("#tnName").value.trim(); if (!name) return toast("先填关键词", true); const [a, t] = $("#tnAct").value.split(":"); post({ name, action: a, target: t || "" }, "已添加"); };
  }
  let exTimer = null;
  async function pollEx() {
    clearTimeout(exTimer);
    const el = $("#exState"); if (!el) return;
    let st; try { st = await api("api/admin/extract"); } catch (e) { el.textContent = e.message; return; }
    let h = `已抽取 <b>${st.extracted}</b> / ${st.all} 场`;
    if (st.running) h += `，正在进行 ${st.done}/${st.total}<div class="progress"><div style="width:${st.total ? st.done / st.total * 100 : 3}%"></div></div>`;
    else if (st.error) h += ` · <span class="tag bad">中断</span> ${esc(st.error)}`;
    else if (st.finished) h += ` · 上次完成：${esc(st.finished)}${st.fail ? `，失败 ${st.fail} 场（再点“补全抽取”会重试）` : ""}`;
    if ((st.errors || []).length) h += `<div style="margin-top:8px;font-size:12.5px">失败原因：${st.errors.map((e) => `<div title="${esc(e.example)}">· ${esc(e.reason)} <b>${e.count}</b> 场 <span class="muted">${esc(e.example.slice(0, 80))}</span></div>`).join("")}</div>`;
    if (!st.running && (st.pending || []).length) h += `<div style="margin-top:8px;font-size:12.5px">还没抽成功的会（点开看内容）：${st.pending.map((p) => `<div><a href="javascript:void 0" class="exP" data-m="${p.id}">${esc(p.title)}</a> <span class="muted">${esc(p.date)}</span></div>`).join("")}</div>`;
    el.innerHTML = h;
    $$(".exP", el).forEach((a) => a.onclick = () => openMeetingModal(+a.dataset.m));
    if (st.running && S.adminTab === "model" && S.view === "admin") exTimer = setTimeout(pollEx, 3000);
  }
  let embTimer = null;
  async function pollEmb() {
    clearTimeout(embTimer);
    const el = $("#embState"); if (!el) return;
    let st; try { st = await api("api/admin/embed"); } catch (e) { el.textContent = e.message; return; }
    const label = { idle: "未启动", loading: "准备中", downloading: "下载模型中", ready: "已就绪", indexing: "正在生成向量", failed: "模型下载失败", error: "出错（会自动重试）" }[st.status] || st.status;
    const pct = st.total ? Math.min(100, st.indexed / st.total * 100) : 0;
    el.innerHTML = `<div><span class="tag ${st.status === "ready" ? "ok" : st.status === "failed" || st.status === "error" ? "bad" : "warn"}">${label}</span> 已生成 <b>${st.indexed}</b>${st.total ? ` / ${st.total}` : ""} 段 ${esc(st.detail || "")}</div>`
      + (st.status === "indexing" ? `<div class="progress"><div style="width:${pct}%"></div></div>` : "")
      + (st.status === "failed" ? `<button class="btn sm" id="embRetry" style="margin-top:8px">重试下载</button>` : "");
    const rb = $("#embRetry"); if (rb) rb.onclick = async () => { await api("api/admin/embed/retry", { method: "POST" }); pollEmb(); };
    if (["loading", "downloading", "indexing"].includes(st.status) && S.adminTab === "model" && S.view === "admin") embTimer = setTimeout(pollEmb, 3000);
  }
  async function admAsks(onlyBad) {
    const el = $("#adm");
    try {
      const r = await api("api/admin/asks" + (onlyBad ? "?bad=1" : ""));
      const st = r.stat || {};
      el.innerHTML = `<div class="card"><h3>提问记录</h3><p class="desc">一共 ${st.n || 0} 个问题，有用 ${st.up || 0}，没用 ${st.down || 0}。被点“没用”的问题可以发给 Claude，用来改进检索和回答。</p>
        <div style="margin-bottom:10px"><button class="btn sm ${onlyBad ? "" : "primary"}" id="aAll">全部</button> <button class="btn sm ${onlyBad ? "primary" : ""}" id="aBad">只看“没用”</button></div>
        <table class="grid"><tr><th style="width:150px">时间</th><th style="width:90px">人</th><th>问题</th><th style="width:60px">评价</th></tr>${r.items.map((a) => `<tr class="arow" data-id="${a.id}" style="cursor:pointer"><td class="muted">${esc(a.created_at)}</td><td>${esc(a.user_name)}</td><td>${esc(a.question)}${a.comment ? `<div class="muted" style="font-size:12px">反馈：${esc(a.comment)}</div>` : ""}<div class="ans" hidden><div class="md" style="margin-top:8px;font-size:13px">${md(a.answer || "")}</div></div></td><td>${a.rating === 1 ? "有用" : a.rating === -1 ? "没用" : ""}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">暂无</td></tr>`}</table></div>`;
      $("#aAll").onclick = () => admAsks(false); $("#aBad").onclick = () => admAsks(true);
      $$(".arow").forEach((tr) => tr.onclick = () => { const a = $(".ans", tr); a.hidden = !a.hidden; });
    } catch (e) { el.textContent = e.message; }
  }
  function showRc(st) {
    const el = $("#rcState"); if (!el) return;
    if (!st || !Object.keys(st).length) { el.textContent = "还没有重新分类过"; return; }
    if (st.running) el.innerHTML = `正在分类 ${st.done}/${st.total}<div class="progress"><div style="width:${st.total ? st.done / st.total * 100 : 3}%"></div></div>`;
    else if (st.error) el.innerHTML = `<span class="tag bad">中断</span> ${esc(st.error)}`;
    else { const s = st.stats || {}; el.textContent = `上次：${st.finished}，${st.total} 场，${st.llm ? "用了大模型" : "只用规则"}；待确认 ${s.pending || 0} 场`; }
  }
  async function pollRc() {
    clearTimeout(pollTimer);
    try { const r = await api("api/admin/settings"); showRc(r.reclassify); if (r.reclassify && r.reclassify.running && S.adminTab === "model" && S.view === "admin") pollTimer = setTimeout(pollRc, 2000); }
    catch { /* 忽略 */ }
  }

  async function admAudit() {
    const el = $("#adm");
    try {
      const r = await api("api/admin/audit");
      el.innerHTML = `<div class="card"><h3>操作记录</h3><table class="grid"><tr><th style="width:160px">时间</th><th style="width:110px">人</th><th style="width:140px">操作</th><th>内容</th></tr>${r.items.map((a) => `<tr><td class="muted">${esc(a.created_at)}</td><td>${esc(a.user_name)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">暂无</td></tr>`}</table></div>`;
    } catch (e) { el.textContent = e.message; }
  }

  boot();
})();
