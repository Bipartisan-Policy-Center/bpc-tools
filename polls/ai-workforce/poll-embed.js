/* BPC poll embeds: component library.
 *
 * One file, no dependencies. Reads poll data in the shape that
 * import_pf_crosstabs.py writes (window.BPCP_DATA, or data passed in), and
 * mounts a question card into any element:
 *
 *   BPCPoll.mount(el, { q: "Q40", view: "stack", rows: "items", ... })
 *
 * or declaratively, which is how the WordPress block uses it:
 *
 *   <div class="bpcp" data-bpcp='{"q":"Q40","view":"stack","rows":"items"}'></div>
 *   <script src=".../poll-embed.js" data-src=".../poll_data.json" defer>
 *
 * Views:
 *   stack   100% stacked bars; rows are groups (one question) or items (a grid,
 *           one group at a time). Optional diverging layout around a center line.
 *   rank    ranked bars for long or select-several lists, one group at a time,
 *           with a tick marking all respondents.
 *   hero    one headline number with a 10 x 10 waffle (or two or three side by side).
 *   donut   parts of a whole for a single-answer question, one group at a time.
 *
 * Motion: bars grow in once when a card scrolls into view (every time, with
 * window.BPCP_REPLAY = true), the headline
 * number counts up, and filter changes animate widths. All of it is off
 * under prefers-reduced-motion (or the .bpcp-reduce class, for testing).
 */
(function () {
  "use strict";

  // Every WordPress block carries the same <script> tag, so the file can run
  // more than once on a page. Only the first copy does anything.
  if (window.BPCPoll) return;
  var SCRIPT = document.currentScript;

  var MIN_N_DEFAULT = 100;

  var DIM_LABELS = {
    "Age Group": "Age",
    "Time in Workforce": "Time in workforce",
    "Sector Group (placeholder)": "Sector",
    "Time in current workplace": "Time at workplace",
    "Work Status": "Work status"
  };

  /* Placeholder line icons, 24 x 24, stroke = currentColor. A final set from
     any one consistent source replaces these; swap the SVG strings here and every card follows. */
  var ICONS = {
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.9l7.6-3.8M8.2 13.1l7.6 3.8"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
    quote: '<path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>',
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
    cap: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    people: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.8.4 5 2.8 5 5.8"/>',
    ballot: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 12l3 3 5-6"/>',
    path: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/>'
  };

  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.spark) + "</svg>";
  }

  function h(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function pct(v) { return v == null ? "n/a" : Math.round(v * 100) + "%"; }
  function fmtN(n) { return Number(n).toLocaleString("en-US"); }
  function sum(vals, idx) {
    var s = 0;
    idx.forEach(function (i) { s += vals[i] || 0; });
    return s;
  }
  function dimLabel(d) { return DIM_LABELS[d] || String(d).replace(/\s*\(.*\)\s*/, ""); }
  function baseLabel(b) {
    if (!b || /^all respondents$/i.test(b)) return "All respondents";
    return b.replace(/\s*\(Q\d+\)\s*$/, "");
  }

  var reduceMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() {
    if (document.documentElement.classList.contains("bpcp-reduce")) return true;
    return reduceMQ ? reduceMQ.matches : false;
  }

  /* ---------- the card shell ---------- */

  function mount(root, cfg, data) {
    data = data || window.BPCP_DATA;
    if (!root.classList.contains("bpcp")) root.classList.add("bpcp");
    var q = data.questions[cfg.q];
    if (!q) {
      root.textContent = "Question " + cfg.q + " is not in the data.";
      return null;
    }
    if (cfg.merge) q = mergeAnswers(q, cfg.merge);
    if (cfg.tables) {  /* draw only these items of a grid (Q48's flow chart leaves out an item PF broke down by other groups) */
      var keep = cfg.tables;
      q = Object.assign({}, q, { tables: q.tables.filter(function (t, i) { return keep.indexOf(i) >= 0; }) });
    }
    var view = VIEWS[cfg.view || "stack"];
    var banner = data.banner;
    /* a question's own breakdowns (q.dims, from the importer) unless the card names some */
    var dims = (cfg.dims || q.dims || data.dimensions).filter(function (d) { return d !== "Total"; });
    var ctx = {
      root: root, cfg: cfg, data: data, q: q, banner: banner, dims: dims, view: view,
      minN: (data.meta && data.meta.min_n) || MIN_N_DEFAULT,
      state: { dim: cfg.dim || dims[0], group: 0, expanded: false },
      played: false
    };
    ctx.colsFor = function (dim) {
      var out = [];
      banner.forEach(function (c, i) { if (c.dim === dim) out.push(i); });
      return out;
    };
    assignId(ctx);
    buildShell(ctx);
    view.render(ctx, false);
    renderTable(ctx);
    addUse(ctx);
    arm(ctx);
    root.__bpcp = ctx;
    return ctx;
  }

  /* cfg.merge: [{label, of: [answer indices]}, ...] draws a question with some answers
     combined (Q48's six answers as four). Values add; "of" indices are the file's. */
  function mergeAnswers(q, merge) {
    var out = {};
    Object.keys(q).forEach(function (k) { out[k] = q[k]; });
    out.tables = q.tables.map(function (t) {
      var nt = {};
      Object.keys(t).forEach(function (k) { nt[k] = t[k]; });
      nt.answers = merge.map(function (m) {
        return { label: m.label, values: t.answers[0].values.map(function (v, col) {
          var tot = 0, any = false;
          m.of.forEach(function (a) { var x = t.answers[a] && t.answers[a].values[col]; if (x != null) { tot += x; any = true; } });
          return any ? Math.round(tot * 10000) / 10000 : null;
        }) };
      });
      return nt;
    });
    return out;
  }

  function buildShell(ctx) {
    var cfg = ctx.cfg, q = ctx.q, t0 = q.tables[0];
    var root = ctx.root;
    root.innerHTML = "";
    var card = h("figure", "bpcp-card");
    ctx.card = card;

    var num = q.id.replace(/^Q/, "");
    var head = h("header", "bpcp-head");
    head.innerHTML = '<span class="bpcp-icon">' + icon(cfg.icon) + "</span>" +
      '<div>' + (compact(ctx) ? "" : '<p class="bpcp-eyebrow">Question ' + esc(num) + " · " + esc(baseLabel(t0.base)) + "</p>") +
      '<h3 class="bpcp-q">' + esc(cfg.title || q.title.replace(/^Q\d+\.\s*/, "")) + "</h3></div>";
    card.appendChild(head);

    if (cfg.know) {
      card.appendChild(h("p", "bpcp-know", icon("bulb") + "<span>" + esc(cfg.know) + "</span>"));
    }

    var filters = h("div", "bpcp-filters");
    var dimsRow = h("div", "bpcp-dims");
    dimsRow.setAttribute("role", "group");
    dimsRow.setAttribute("aria-label", "Break down results by");
    dimsRow.appendChild(h("span", "bpcp-filter-label", "Break down by"));
    ctx.dims.forEach(function (d) {
      var b = h("button", "bpcp-btn", esc(dimLabel(d)));
      b.type = "button";
      b.dataset.dim = d;
      b.setAttribute("aria-pressed", String(d === ctx.state.dim));
      b.addEventListener("click", function () {
        if (ctx.state.dim === d) return;
        ctx.state.dim = d;
        ctx.state.group = 0;
        syncFilters(ctx);
        ctx.view.render(ctx, true);
        renderTable(ctx);
        track(ctx, "filter_dim");
      });
      dimsRow.appendChild(b);
    });
    filters.appendChild(dimsRow);
    if (ctx.view.oneGroup || ctx.cfg.rows === "items") {
      ctx.chips = h("div", "bpcp-chips");
      ctx.chips.setAttribute("role", "group");
      ctx.chips.setAttribute("aria-label", "Show one group");
      filters.appendChild(ctx.chips);
    }
    if (!ctx.dims.length) filters.hidden = true;  /* all respondents only: no buttons */
    card.appendChild(filters);
    ctx.filters = filters;

    ctx.legend = h("ul", "bpcp-legend");
    card.appendChild(ctx.legend);
    ctx.plot = h("div", "bpcp-plot");
    card.appendChild(ctx.plot);

    ctx.foot = h("p", "bpcp-foot");
    card.appendChild(ctx.foot);

    var det = h("details", "bpcp-table");
    det.appendChild(h("summary", null, "Show the numbers"));
    det.addEventListener("toggle", function () { if (det.open) track(ctx, "numbers_open"); });
    ctx.tableWrap = h("div", "bpcp-scroll");
    det.appendChild(ctx.tableWrap);
    card.appendChild(det);

    ctx.tip = h("div", "bpcp-tip");
    ctx.tip.hidden = true;
    card.appendChild(ctx.tip);
    wireTip(ctx);

    root.appendChild(card);
    syncFilters(ctx);
  }

  /* n = 0 means the workbook has no figures for this group on this item (PF broke Q48's
     "planned major" item down by different groups), not that nobody answered. */
  function tooFewText(n) {
    return n ? "Too few respondents to report (n = " + fmtN(n) + ")" : "Not reported for this group";
  }

  function groupSmall(ctx, col) {
    /* a group is too small if any table it would draw falls under the floor */
    return ctx.q.tables.some(function (t) {
      return (t.n_unweighted[col] || 0) < ctx.minN && !(t.item && /major/i.test(t.item));
    });
  }

  function syncFilters(ctx) {
    ctx.filters.querySelectorAll(".bpcp-dims .bpcp-btn").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.dim === ctx.state.dim));
    });
    if (!ctx.chips) return;
    ctx.chips.innerHTML = "";
    [0].concat(ctx.colsFor(ctx.state.dim)).forEach(function (col) {
      var label = col === 0 ? "All respondents" : ctx.banner[col].label;
      var small = col !== 0 && groupSmall(ctx, col);
      var b = h("button", "bpcp-btn bpcp-chip", esc(label));
      b.type = "button";
      b.setAttribute("aria-pressed", String(col === ctx.state.group));
      if (small) {
        b.disabled = true;
        b.title = "Fewer than " + ctx.minN + " respondents";
        b.innerHTML = esc(label) + ' <span aria-hidden="true">· n&lt;' + ctx.minN + "</span>";
      }
      b.addEventListener("click", function () {
        ctx.state.group = col;
        syncFilters(ctx);
        ctx.view.render(ctx, true);
        renderTable(ctx);
        track(ctx, "filter_group");
      });
      ctx.chips.appendChild(b);
    });
  }

  function setLegend(ctx, items) {
    ctx.legend.innerHTML = items.map(function (it) {
      var sw = it.tick ? '<span class="bpcp-sw bpcp-sw-tick"></span>' : '<span class="bpcp-sw c-' + it.color + '"></span>';
      return "<li>" + sw + esc(it.label) + "</li>";
    }).join("");
  }

  /* Compact cards (data.meta.compact, or cfg.compact): no "Question N" eyebrow, and the
     footer keeps only who was asked (when it isn't everyone), the chart's own notes,
     and the source. The page's text carries the method. Team edits, November 30. */
  function compact(ctx) { return ctx.cfg.compact != null ? !!ctx.cfg.compact : !!(ctx.data.meta && ctx.data.meta.compact); }

  function setFoot(ctx, n, extra) {
    var t0 = ctx.q.tables[0];
    if (compact(ctx)) {
      var c = [];
      if (baseLabel(t0.base) !== "All respondents") c.push("Asked of: " + esc(baseLabel(t0.base)) + ". " + (n != null ? "n = " + fmtN(n) + " (unweighted)." : ""));
      if (extra) c.push(esc(extra));
      c.push(esc(ctx.cfg.source || ""));
      ctx.foot.innerHTML = c.map(function (l) { return "<span>" + l + "</span>"; }).join("");
      return;
    }
    var lines = [
      "Asked of: " + esc(baseLabel(t0.base)) + ". " + (n != null ? "n = " + fmtN(n) + " (unweighted)." : ""),
      "Groups with fewer than " + ctx.minN + " respondents are not shown. Percentages may not add to 100 because of rounding."
    ];
    if (extra) lines.push(esc(extra));
    lines.push(esc(ctx.cfg.source || "Source: PF Global poll for the Bipartisan Policy Center. PLACEHOLDER DATA."));
    ctx.foot.innerHTML = lines.map(function (l) { return "<span>" + l + "</span>"; }).join("");
  }

  /* ---------- tooltip ---------- */

  function wireTip(ctx) {
    var card = ctx.card, tip = ctx.tip;
    function show(target, x, y) {
      tip.innerHTML = target.dataset.tip;
      tip.hidden = false;
      var r = card.getBoundingClientRect();
      var w = tip.offsetWidth, ht = tip.offsetHeight;
      var left = Math.min(Math.max(x - r.left - w / 2, 0), r.width - w);
      var top = y - r.top - ht - 12;
      if (top < 0) top = y - r.top + 16;
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }
    card.addEventListener("pointermove", function (e) {
      var t = e.target.closest ? e.target.closest("[data-tip]") : null;
      if (!t) { tip.hidden = true; return; }
      show(t, e.clientX, e.clientY);
    });
    card.addEventListener("pointerleave", function () { tip.hidden = true; });
    card.addEventListener("focusin", function (e) {
      var t = e.target.closest ? e.target.closest("[data-tip]") : null;
      if (!t) return;
      var r = t.getBoundingClientRect();
      show(t, r.left + r.width / 2, r.top);
    });
    card.addEventListener("focusout", function () { tip.hidden = true; });
  }

  /* ---------- table view ---------- */

  function renderTable(ctx) {
    var td = ctx.view.table(ctx);
    var html = "<table><thead><tr>" + td.head.map(function (c) { return "<th scope=\"col\">" + esc(c) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + td.rows.map(function (r) {
        return "<tr>" + r.map(function (c, i) {
          return i === 0 ? "<th scope=\"row\">" + esc(c) + "</th>" : "<td>" + esc(c) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
    ctx.tableWrap.innerHTML = html;
  }

  /* ---------- motion ---------- */

  var observer = null;
  // Replay mode (window.BPCP_REPLAY = true; the workbench sets it for review):
  // a card resets when it leaves the screen and plays again when it returns.
  // Off on live pages, where each card animates once.
  function replayMode() { return window.BPCP_REPLAY === true; }
  function reset(ctx) {
    ctx.card.classList.add("bpcp-pre");
    if (ctx.view === hero) heroReset(ctx);
    ctx.waiting = true;
  }
  function arm(ctx) {
    if (reduced() || !("IntersectionObserver" in window)) { ctx.played = true; return; }  /* no observer: no "view" event either */
    var r = ctx.root.getBoundingClientRect();
    var onScreen = r.top < window.innerHeight && r.bottom > 0;
    if (onScreen) play(ctx);  /* already on screen: grow in right away */
    else { ctx.card.classList.add("bpcp-pre"); ctx.waiting = true; }
    if (onScreen && !replayMode()) return;
    if (!observer) {
      observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var c = en.target.__bpcp;
          if (!c) return;
          if (en.isIntersecting && en.intersectionRatio >= 0.3 && c.waiting) {
            c.waiting = false;
            if (!replayMode()) observer.unobserve(en.target);
            play(c);
          } else if (!en.isIntersecting && replayMode() && !c.waiting) {
            reset(c);
          }
        });
      }, { threshold: [0, 0.3] });
    }
    observer.observe(ctx.root);
  }

  function play(ctx) {
    if (!ctx) return;
    ctx.played = true;
    if (!ctx.seen) { ctx.seen = true; track(ctx, "view"); }
    if (reduced()) { ctx.card.classList.remove("bpcp-pre"); if (ctx.view.settle) ctx.view.settle(ctx); return; }
    ctx.card.classList.add("bpcp-pre");
    void ctx.card.offsetWidth;  /* commit the collapsed state before releasing it */
    requestAnimationFrame(function () {
      ctx.card.classList.remove("bpcp-pre");
      if (ctx.view.intro) ctx.view.intro(ctx);
    });
  }

  /* ---------- view: stack ---------- */

  function stackSpec(ctx) {
    var cfg = ctx.cfg, n = ctx.q.tables[0].answers.length;
    var side = cfg.side || [];
    var order = cfg.order;
    if (!order) {
      order = [];
      for (var i = 0; i < n; i++) if (side.indexOf(i) < 0) order.push(i);
    }
    var div = cfg.diverge || null;
    var colors = {};
    Object.keys(cfg.colors || {}).forEach(function (k) { colors[k] = cfg.colors[k]; });
    if (!div) {
      /* a plain 100% bar keeps "Don't know" inside, as a grey last segment, so every bar ends flush */
      side.forEach(function (a) { if (!colors[a]) colors[a] = "dk"; });
      order = order.concat(side);
      side = [];
    }
    var visual = div ? div.neg.slice().reverse().concat(div.pos) : order;
    return { side: side, order: order, div: div, visual: visual, colors: colors };
  }

  function stackRows(ctx) {
    var q = ctx.q, st = ctx.state, rows = [];
    if (ctx.cfg.rows === "items") {
      q.tables.forEach(function (t, i) {
        rows.push({ key: "i" + i, label: t.item, n: t.n_unweighted[st.group], small: t.n_unweighted[st.group] < ctx.minN,
                    values: t.answers.map(function (a) { return a.values[st.group]; }) });
      });
    } else {
      var t = q.tables[ctx.cfg.table || 0];
      [0].concat(ctx.colsFor(st.dim)).forEach(function (col) {
        rows.push({ key: "c" + col, label: col === 0 ? "All respondents" : ctx.banner[col].label, total: col === 0,
                    n: t.n_unweighted[col], small: t.n_unweighted[col] < ctx.minN,
                    values: t.answers.map(function (a) { return a.values[col]; }) });
      });
    }
    return rows;
  }

  function stackScale(ctx, sp) {
    /* fixed across every group and item, so the center line never jumps on a filter change */
    if (!sp.div) return { negMax: 0, posMax: 1, span: 1 };
    var negMax = 0, posMax = 0;
    ctx.q.tables.forEach(function (t) {
      t.n_unweighted.forEach(function (n, col) {
        if (n < ctx.minN) return;
        var vals = t.answers.map(function (a) { return a.values[col]; });
        negMax = Math.max(negMax, sum(vals, sp.div.neg));
        posMax = Math.max(posMax, sum(vals, sp.div.pos));
      });
    });
    return { negMax: negMax, posMax: posMax, span: negMax + posMax };
  }

  function segDenom(sp, scale, a) {
    /* each half of a diverging track spans its own maximum; a plain track spans 100% */
    if (!sp.div) return 1;
    return sp.div.neg.indexOf(a) >= 0 ? scale.negMax : scale.posMax;
  }

  function fitLabels(ctx) {
    /* show a value inside its segment only when it has room (about 30px) */
    ctx.plot.querySelectorAll(".bpcp-seg").forEach(function (seg) {
      var px = seg.parentNode.offsetWidth * parseFloat(seg.style.width) / 100;
      seg.textContent = px >= 30 ? seg.dataset.label : "";
    });
  }

  function segHTML(ctx, row, a, sp, scale, i) {
    var t0 = ctx.q.tables[0];
    var v = row.values[a] || 0;
    var w = (v / segDenom(sp, scale, a)) * 100;
    var label = t0.answers[a].label;
    var tip = segTip(label, row, v);
    return '<div class="bpcp-seg c-' + (sp.colors[a] || "s3") + '" data-a="' + a + '" data-label="' + pct(v) + '" style="width:' + w.toFixed(2) +
      '%;--i:' + i + '" data-tip="' + esc(tip) + '" tabindex="0" aria-label="' + esc(label + ", " + row.label + ": " + pct(v)) + '">' +
      "</div>";
  }

  /* The group's n sits in the tooltip and the numbers table, not under the label. */
  function segTip(label, row, v) {
    return esc(label) + "<br>" + esc(row.label) + ": <b>" + pct(v) + "</b><br>n = " + fmtN(row.n);
  }

  function rowInner(ctx, row, sp, scale, i) {
    var lab = '<div class="bpcp-rlab" data-tip="' + esc(esc(row.label) + "<br>n = " + fmtN(row.n)) + '"><span class="bpcp-name">' + esc(row.label) +
      '</span><span class="bpcp-n">n = ' + fmtN(row.n) + "</span></div>";
    if (row.small) {
      return lab + '<div class="bpcp-toofew">' + esc(tooFewText(row.n)) + "</div>";
    }
    var track;
    if (sp.div) {
      var c = (scale.negMax / scale.span) * 100;
      track = '<div class="bpcp-track is-div" style="--c:' + c.toFixed(2) + '%">' +
        '<div class="bpcp-half bpcp-neg" style="width:' + c.toFixed(2) + '%">' +
        sp.div.neg.slice().reverse().map(function (a) { return segHTML(ctx, row, a, sp, scale, i); }).join("") + "</div>" +
        '<div class="bpcp-half bpcp-pos" style="width:' + (100 - c).toFixed(2) + '%">' +
        sp.div.pos.map(function (a) { return segHTML(ctx, row, a, sp, scale, i); }).join("") + "</div></div>";
    } else {
      track = '<div class="bpcp-track"><div class="bpcp-half bpcp-pos" style="width:100%">' +
        sp.order.map(function (a) { return segHTML(ctx, row, a, sp, scale, i); }).join("") + "</div></div>";
    }
    var side = sp.side.length ? '<div class="bpcp-side" title="' + esc(sp.side.map(function (a) { return ctx.q.tables[0].answers[a].label; }).join(", ")) + '">' +
      '<span class="bpcp-sw c-dk"></span><span class="bpcp-side-v">' + (ctx.cfg.sideLabel || "DK") + " " + pct(sum(row.values, sp.side)) + "</span></div>" : "";
    return lab + track + side;
  }

  var stack = {
    render: function (ctx, animate) {
      var sp = stackSpec(ctx), scale = stackScale(ctx, sp), rows = stackRows(ctx);
      var t0 = ctx.q.tables[0];
      var legend = sp.visual.map(function (a) { return { label: t0.answers[a].label, color: sp.colors[a] || "s3" }; });
      if (sp.side.length) legend.push({ label: (ctx.cfg.sideLabel || "DK") + " = " + sp.side.map(function (a) { return t0.answers[a].label; }).join(", "), color: "dk" });
      setLegend(ctx, legend);

      var existing = {};
      Array.prototype.forEach.call(ctx.plot.children, function (el) { existing[el.dataset.key] = el; });
      var seen = {};
      rows.forEach(function (row, i) {
        seen[row.key] = true;
        var el = existing[row.key];
        var sameShape = el && el.dataset.small === String(!!row.small);
        if (sameShape && !row.small) {
          /* update in place so widths glide to their new values */
          el.querySelectorAll(".bpcp-seg").forEach(function (seg) {
            var a = +seg.dataset.a, v = row.values[a] || 0, w = (v / segDenom(sp, scale, a)) * 100;
            var label = t0.answers[a].label;
            seg.style.width = w.toFixed(2) + "%";
            seg.dataset.label = pct(v);
            seg.dataset.tip = segTip(label, row, v);
            seg.setAttribute("aria-label", label + ", " + row.label + ": " + pct(v));
          });
          el.querySelector(".bpcp-n").textContent = "n = " + fmtN(row.n);
          el.querySelector(".bpcp-rlab").dataset.tip = esc(row.label) + "<br>n = " + fmtN(row.n);
          var sd = el.querySelector(".bpcp-side");
          if (sd && sp.side.length) sd.querySelector(".bpcp-side-v").textContent = (ctx.cfg.sideLabel || "DK") + " " + pct(sum(row.values, sp.side));
          ctx.plot.appendChild(el);  /* keeps DOM order equal to row order */
        } else {
          if (el) el.remove();
          el = h("div", "bpcp-row" + (row.total ? " is-total" : "") + (sp.side.length ? "" : " no-side"), rowInner(ctx, row, sp, scale, i));
          el.dataset.key = row.key;
          el.dataset.small = String(!!row.small);
          ctx.plot.appendChild(el);
          if (animate && !reduced()) {
            var segs = el.querySelectorAll(".bpcp-seg");
            segs.forEach(function (s) { s.classList.add("is-enter"); });
            void el.offsetWidth;
            requestAnimationFrame(function () { segs.forEach(function (s) { s.classList.remove("is-enter"); }); });
          }
        }
      });
      Object.keys(existing).forEach(function (k) { if (!seen[k]) existing[k].remove(); });

      fitLabels(ctx);
      if (!ctx.ro && "ResizeObserver" in window) {
        ctx.ro = new ResizeObserver(function () { fitLabels(ctx); });
        ctx.ro.observe(ctx.plot);
      }
      var hidden = rows.filter(function (r) { return r.small; }).length;
      setFoot(ctx, ctx.q.tables[0].n_unweighted[ctx.cfg.rows === "items" ? ctx.state.group : 0]);
      ctx.plot.dataset.hidden = hidden;
    },
    table: function (ctx) {
      var sp = stackSpec(ctx), t0 = ctx.q.tables[0];
      var cols = sp.visual.concat(sp.side);
      var head = [ctx.cfg.rows === "items" ? "Item" : "Group"].concat(cols.map(function (a) { return t0.answers[a].label; }), ["n"]);
      var rows = stackRows(ctx).map(function (r) {
        return [r.label].concat(cols.map(function (a) { return r.small ? "—" : pct(r.values[a]); }), [fmtN(r.n)]);
      });
      return { head: head, rows: rows };
    }
  };

  /* ---------- view: rank ---------- */

  var rank = {
    oneGroup: true,
    render: function (ctx, animate) {
      var cfg = ctx.cfg, t = ctx.q.tables[cfg.table || 0], g = ctx.state.group;
      var hide = cfg.hide || [];
      var idx = t.answers.map(function (a, i) { return i; }).filter(function (i) { return hide.indexOf(i) < 0; });
      idx.sort(function (a, b) { return (t.answers[b].values[0] || 0) - (t.answers[a].values[0] || 0); });
      var max = 0;
      idx.forEach(function (i) { t.answers[i].values.forEach(function (v, col) { if (t.n_unweighted[col] >= ctx.minN) max = Math.max(max, v || 0); }); });
      max = Math.min(1, Math.ceil(max * 10) / 10);
      var top = cfg.top || idx.length;
      var shown = ctx.state.expanded ? idx : idx.slice(0, top);
      var gLabel = g === 0 ? "All respondents" : ctx.banner[g].label;
      ctx.rankDrawn = { t: t, g: g, shown: shown, max: max, gLabel: gLabel };

      setLegend(ctx, g === 0 ? [{ label: "All respondents", color: "s2" }]
        : [{ label: gLabel, color: "s2" }, { label: "All respondents", tick: true }]);

      var wrap = ctx.plot.querySelector(".bpcp-rank");
      var fresh = !wrap;
      if (fresh) { wrap = h("div", "bpcp-rank"); ctx.plot.innerHTML = ""; ctx.plot.appendChild(wrap); }
      var existing = {};
      Array.prototype.forEach.call(wrap.children, function (el) { existing[el.dataset.key] = el; });
      wrap.innerHTML = "";
      shown.forEach(function (i, k) {
        var a = t.answers[i], v = a.values[g] || 0, tot = a.values[0] || 0;
        var el = existing["a" + i];
        if (!el) {
          el = h("div", "bpcp-rrow",
            '<div class="bpcp-rlabel">' + esc(a.label) + "</div>" +
            '<div class="bpcp-rbar"><div class="bpcp-rtrack"><div class="bpcp-rfill" style="width:0;--i:' + k + '"></div>' +
            '<div class="bpcp-rtick"></div></div><div class="bpcp-rval"></div></div>');
          el.dataset.key = "a" + i;
        }
        var fill = el.querySelector(".bpcp-rfill"), tick = el.querySelector(".bpcp-rtick");
        el.querySelector(".bpcp-rval").textContent = pct(v);
        var tip = esc(a.label) + "<br>" + esc(gLabel) + ": <b>" + pct(v) + "</b>" + (g ? "<br>All respondents: " + pct(tot) : "") + "<br>n = " + fmtN(t.n_unweighted[g]);
        el.querySelector(".bpcp-rbar").dataset.tip = tip;
        wrap.appendChild(el);
        requestAnimationFrame(function () {
          fill.style.width = (v / max * 100).toFixed(2) + "%";
          tick.style.left = (tot / max * 100).toFixed(2) + "%";
          tick.style.opacity = g === 0 ? "0" : "1";
        });
      });
      var btn = ctx.plot.querySelector(".bpcp-more");
      if (idx.length > top) {
        if (!btn) {
          btn = h("button", "bpcp-btn bpcp-chip bpcp-more");
          btn.type = "button";
          btn.addEventListener("click", function () {
            ctx.state.expanded = !ctx.state.expanded;
            track(ctx, ctx.state.expanded ? "expand" : "collapse");
            rank.render(ctx, true);
            renderTable(ctx);
          });
          ctx.plot.appendChild(btn);
        }
        btn.textContent = ctx.state.expanded ? "Show the top " + top : "Show all " + idx.length + " answers";
      }
      var note = ctx.q.kind === "multi" ? "Respondents could choose more than one answer, so totals add to more than 100%." : null;
      setFoot(ctx, t.n_unweighted[g], note);
    },
    image: function (ctx) {
      var d = ctx.rankDrawn, t = d.t, g = d.g;
      var notes = [];
      if (ctx.q.kind === "multi") notes.push("Respondents could choose more than one answer, so totals add to more than 100%.");
      notes.push("Asked of: " + baseLabel(t.base) + ". n = " + fmtN(t.n_unweighted[g]) + " (unweighted).");
      notes.push(ctx.cfg.source || "Source: PF Global poll for the Bipartisan Policy Center. PLACEHOLDER DATA.");
      return {
        eyebrow: "Question " + ctx.q.id.replace(/^Q/, "") + " \u00b7 " + baseLabel(ctx.q.tables[0].base),
        title: ctx.cfg.title || ctx.q.title.replace(/^Q\d+\.\s*/, ""),
        group: d.gLabel, tickLabel: g ? "All respondents" : null, max: d.max,
        rows: d.shown.map(function (i) {
          var a = t.answers[i];
          return { label: a.label, value: a.values[g] || 0, text: pct(a.values[g] || 0), tick: g ? (a.values[0] || 0) : null };
        }),
        notes: notes,
        file: "bpc-ai-workforce-poll-" + ctx.q.id.toLowerCase() + "-" + d.gLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      };
    },
    table: function (ctx) {
      var t = ctx.q.tables[ctx.cfg.table || 0], g = ctx.state.group;
      var head = ["Answer", "All respondents"];
      if (g) head.push(ctx.banner[g].label);
      var rows = t.answers.map(function (a) {
        var r = [a.label, pct(a.values[0])];
        if (g) r.push(pct(a.values[g]));
        return r;
      });
      rows.push(["n"].concat(g ? [fmtN(t.n_unweighted[0]), fmtN(t.n_unweighted[g])] : [fmtN(t.n_unweighted[0])]));
      return { head: head, rows: rows };
    }
  };

  /* ---------- view: hero (headline number + waffle) ---------- */

  /* cfg.items: [{table, sum, says, label}, ...] puts two or three headline
     numbers side by side under one set of filters; without it, the card's own
     table/sum/says make a single one. */
  function heroParts(ctx) {
    var c = ctx.cfg;
    return c.items || [{ table: c.table, sum: c.sum, says: c.says }];
  }

  function heroValue(ctx, col, part) {
    part = part || heroParts(ctx)[0];
    var q = part.q ? ctx.data.questions[part.q] : ctx.q;  /* an item can come from another question (Q26 + Q27) */
    var t = q.tables[part.table || 0];
    return sum(t.answers.map(function (a) { return a.values[col]; }), part.sum || [0]);
  }

  var hero = {
    oneGroup: true,
    render: function (ctx, animate) {
      var g = ctx.state.group, parts = heroParts(ctx), multi = parts.length > 1;
      if (!ctx.heroBoxes) {
        var wrap = h("div", "bpcp-heroes" + (multi ? " is-multi" : ""));
        ctx.heroBoxes = parts.map(function (part) {
          var box = h("div", "bpcp-hero",
            '<div><div class="bpcp-big" aria-live="polite"></div><p class="bpcp-says"></p><p class="bpcp-compare"></p></div>' +
            '<div class="bpcp-waffle" role="img"></div>');
          var waffle = box.querySelector(".bpcp-waffle");
          for (var i = 0; i < 100; i++) waffle.appendChild(h("span", "bpcp-cell"));
          wrap.appendChild(box);
          return { el: box, part: part, shown: 0, target: 0, raf: 0 };
        });
        ctx.plot.innerHTML = "";
        ctx.plot.appendChild(wrap);
      }
      setLegend(ctx, []);
      ctx.legend.hidden = true;
      var gLabel = g === 0 ? "All respondents" : ctx.banner[g].label;
      ctx.heroBoxes.forEach(function (b) {
        var v = heroValue(ctx, g, b.part);
        b.el.querySelector(".bpcp-says").textContent = b.part.says || "";
        b.el.querySelector(".bpcp-compare").textContent = g === 0 ? "Among all respondents" :
          "Among " + gLabel + " (all respondents: " + pct(heroValue(ctx, 0, b.part)) + ")";
        b.el.querySelector(".bpcp-waffle").setAttribute("aria-label", Math.round(v * 100) + " of 100 squares filled");
        b.target = v;
        if (animate && ctx.played && !reduced()) countTo(b, v); else setHero(b, v);
      });
      setFoot(ctx, ctx.q.tables[parts[0].table || 0].n_unweighted[g]);
    },
    intro: function (ctx) { ctx.heroBoxes.forEach(function (b) { countTo(b, b.target, 0); }); },
    settle: function (ctx) { ctx.heroBoxes.forEach(function (b) { setHero(b, b.target); }); },
    table: function (ctx) {
      var parts = heroParts(ctx);
      var head = ["Group"].concat(parts.map(function (p) {
        return p.label || (parts.length > 1 ? ctx.q.tables[p.table || 0].item : ctx.cfg.tableLabel || "Share");
      }), ["n"]);
      var rows = [0].concat(ctx.colsFor(ctx.state.dim)).map(function (col) {
        var t = ctx.q.tables[parts[0].table || 0];
        var small = t.n_unweighted[col] < ctx.minN;
        return [col === 0 ? "All respondents" : ctx.banner[col].label]
          .concat(parts.map(function (p) { return small ? "—" : pct(heroValue(ctx, col, p)); }), [fmtN(t.n_unweighted[col])]);
      });
      return { head: head, rows: rows };
    }
  };

  function heroReset(ctx) { (ctx.heroBoxes || []).forEach(function (b) { setHero(b, 0); }); }

  function setHero(b, v) {
    b.el.querySelector(".bpcp-big").textContent = pct(v);
    var on = Math.round(v * 100);
    b.el.querySelectorAll(".bpcp-cell").forEach(function (c, i) {
      c.style.transitionDelay = "0s";
      c.classList.toggle("on", i < on);
    });
    b.shown = v;
  }

  function countTo(b, v, from) {
    var big = b.el.querySelector(".bpcp-big");
    var start = from != null ? from : (b.shown || 0);
    var t0 = null, dur = 900;
    if (b.raf) cancelAnimationFrame(b.raf);
    var cells = b.el.querySelectorAll(".bpcp-cell"), on = Math.round(v * 100), prev = Math.round(start * 100);
    cells.forEach(function (c, i) {
      var lo = Math.min(on, prev), d = Math.abs(i - lo);
      c.style.transitionDelay = (i >= Math.min(on, prev) && i < Math.max(on, prev) ? d * 8 : 0) + "ms";
      c.classList.toggle("on", i < on);
    });
    if (from === 0) cells.forEach(function (c, i) { c.style.transitionDelay = i * 8 + "ms"; });
    function step(ts) {
      if (t0 == null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      big.textContent = pct(start + (v - start) * e);
      if (p < 1) b.raf = requestAnimationFrame(step);
    }
    b.raf = requestAnimationFrame(step);
    b.shown = v;
  }

  /* ---------- view: flow (AP VoteCast-style flow chart) ----------
   * Each group of the chosen breakdown is a bar along the top, as wide as its
   * weighted share of respondents. The bar splits into ribbons that run down to
   * the answers, so the answer nodes at the bottom add up to the topline.
   * Ported from the chart options page (work/2026-11_ai-poll-viz-examples).
   *
   * cfg: order (answer indices, left to right), colors ({answer: token}),
   *      phrases ({answer: "trust the Democratic Party more"}),
   *      sentence ("{pct} of {noun} {phrase} with {item}."),
   *      nouns ({dimension: "respondents ages {g}"}; "Total" names the whole base),
   *      color ("group" | "answer")
   */
  var SVGNS = "http://www.w3.org/2000/svg";
  var GROUP_HUES = 5;  /* five validated group hues; more groups switch to answer colors */

  function svgEl(name, attrs, parent) {
    var n = document.createElementNS(SVGNS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function r1(v) { return Math.round(v * 10) / 10; }
  function splitLabel(s, max) {
    if (s.length <= max) return [s];
    var mid = s.length / 2, best = -1;
    for (var i = 0; i < s.length; i++) if (s[i] === " " && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
    return best < 0 ? [s] : [s.slice(0, best), s.slice(best + 1)];
  }
  function spreadLabels(items, W, pad) {
    /* keep a row of labels from overlapping: push right, then pull back inside the width */
    var left = [];
    items.forEach(function (it) { it.w = it.el.getBBox().width; left.push(it.cx - it.w / 2); });
    for (var i = 0; i < items.length; i++) {
      var minL = i === 0 ? 0 : left[i - 1] + items[i - 1].w + pad;
      if (left[i] < minL) left[i] = minL;
    }
    for (var k = items.length - 1; k >= 0; k--) {
      var maxL = k === items.length - 1 ? W - items[k].w : left[k + 1] - pad - items[k].w;
      if (left[k] > maxL) left[k] = maxL;
    }
    items.forEach(function (it, j) {
      var dx = left[j] + it.w / 2 - it.cx;
      if (Math.abs(dx) > 0.5) it.el.setAttribute("transform", "translate(" + r1(dx) + ",0)");
    });
  }

  function flowNoun(ctx, col) {
    if (col < 0) return (ctx.cfg.nouns || {}).Total || "all respondents";
    var g = ctx.banner[col].label, tpl = (ctx.cfg.nouns || {})[ctx.banner[col].dim] || "respondents in the {g} group";
    return tpl.replace("{g}", g).replace("{glc}", g.toLowerCase());
  }
  function flowRow(ctx, col) {
    var t = ctx.q.tables[ctx.state.item];
    return t.answers.map(function (a) { return a.values[col < 0 ? 0 : col] || 0; });
  }
  function flowSentence(ctx, col, a) {
    var t = ctx.q.tables[ctx.state.item], cfg = ctx.cfg;
    var item = t.item ? t.item.charAt(0).toLowerCase() + t.item.slice(1) : "";
    return (cfg.sentence || "{pct} of {noun} {phrase}.")
      .replace("{pct}", pct(flowRow(ctx, col)[a]))
      .replace("{noun}", flowNoun(ctx, col))
      .replace("{phrase}", (cfg.phrases || {})[a] || "answered “" + t.answers[a].label + "”")
      .replace("{item}", item);
  }
  function answerFill(ctx, a) { return "var(--bpcp-" + ((ctx.cfg.colors || {})[a] || "mid") + ")"; }

  function buildFlowUI(ctx) {
    var cfg = ctx.cfg, q = ctx.q, st = ctx.state;
    var ui = h("div", "bpcp-flow-ui");
    if (q.tables.length > 1) {
      var id = "bpcp-item-" + Math.random().toString(36).slice(2, 8);
      var wrap = h("div", "bpcp-flow-item", '<label class="bpcp-filter-label" for="' + id + '">' + esc(cfg.itemPrompt || "Area") + "</label>");
      var sel = h("select", "bpcp-select");
      sel.id = id;
      q.tables.forEach(function (t, i) {
        var o = h("option", null, esc((cfg.itemLabels || [])[i] || t.item));
        o.value = i;
        sel.appendChild(o);
      });
      sel.value = st.item;
      sel.addEventListener("change", function () { st.item = +sel.value; st.sel = -1; flow.render(ctx, true); renderTable(ctx); track(ctx, "flow_item"); });
      wrap.appendChild(sel);
      ui.appendChild(wrap);
    }
    var seg = h("div", "bpcp-seg-ctl");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Ribbon color");
    seg.appendChild(h("span", "bpcp-filter-label", "Ribbon color"));
    [["group", "By group"], ["answer", "By answer"]].forEach(function (o) {
      var b = h("button", "bpcp-btn bpcp-chip", o[1]);
      b.type = "button";
      b.dataset.color = o[0];
      b.addEventListener("click", function () { st.color = o[0]; flow.render(ctx, false); track(ctx, "flow_color", { poll_value: o[0] }); });
      seg.appendChild(b);
    });
    ui.appendChild(seg);
    var ro = h("div", "bpcp-flow-ro",
      '<p class="bpcp-ro-who"></p><p class="bpcp-ro-line"></p><p class="bpcp-ro-vals"></p><p class="bpcp-ro-hint"></p>');
    var chart = h("div", "bpcp-flow-chart");
    var svg = svgEl("svg", { role: "img" });
    chart.appendChild(svg);
    ctx.plot.innerHTML = "";
    ctx.plot.appendChild(ui);
    ctx.plot.appendChild(ro);
    ctx.plot.appendChild(chart);
    ctx.flowUI = { ui: ui, seg: seg, ro: ro, chart: chart, svg: svg, lastW: 0 };

    svg.addEventListener("pointerover", function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains("bpcp-rib")) return;
      chart.querySelectorAll(".is-hov").forEach(function (n) { n.classList.remove("is-hov"); });
      t.classList.add("is-hov");
      chart.setAttribute("data-hov", "");
    });
    svg.addEventListener("pointerout", function (e) {
      if (e.target.classList && e.target.classList.contains("bpcp-rib")) {
        e.target.classList.remove("is-hov");
        chart.removeAttribute("data-hov");
      }
    });
    svg.addEventListener("click", function (e) {
      var g = e.target.closest ? e.target.closest("[data-col]") : null;
      if (g) { var c = +g.getAttribute("data-col"); flowSelect(ctx, st.sel === c ? -1 : c); track(ctx, "filter_group"); }
      else flowSelect(ctx, -1);
    });
    ctx.card.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && st.sel >= 0) flowSelect(ctx, -1);
    });
    if ("ResizeObserver" in window) {
      new ResizeObserver(function () {
        var w = Math.floor(chart.clientWidth);
        if (w !== ctx.flowUI.lastW) drawFlow(ctx, false);
      }).observe(chart);
    }
  }

  function flowSelect(ctx, col) {
    ctx.state.sel = col;
    var chart = ctx.flowUI.chart;
    if (col < 0) chart.removeAttribute("data-sel"); else chart.setAttribute("data-sel", "");
    chart.querySelectorAll("[data-col]").forEach(function (n) {
      var on = +n.getAttribute("data-col") === col;
      n.classList.toggle("is-on", on);
      if (n.classList.contains("bpcp-grp")) n.setAttribute("aria-pressed", String(on));
    });
    flowReadout(ctx);
  }

  function flowReadout(ctx) {
    var ro = ctx.flowUI.ro, col = ctx.state.sel, fd = ctx.flowData, row = flowRow(ctx, col);
    var lead = fd.order[0];
    fd.order.forEach(function (a) { if (row[a] > row[lead]) lead = a; });
    ro.querySelector(".bpcp-ro-who").textContent = col < 0 ? "All respondents" : ctx.banner[col].label;
    ro.querySelector(".bpcp-ro-line").textContent = flowSentence(ctx, col, lead);
    ro.querySelector(".bpcp-ro-vals").innerHTML = fd.order.map(function (a) {
      return '<span><i style="background:' + answerFill(ctx, a) + '"></i>' + esc(fd.t.answers[a].label) + " <b>" + pct(row[a]) + "</b></span>";
    }).join("");
    ro.querySelector(".bpcp-ro-hint").textContent = col < 0
      ? "Select a group, or hover over a ribbon, to see its numbers."
      : "Select the group again, or press Escape, to return to all respondents.";
  }

  function drawFlow(ctx, animate) {
    var fd = ctx.flowData, ui = ctx.flowUI, svg = ui.svg;
    var W = Math.floor(ui.chart.clientWidth);
    if (W < 200) return;  /* hidden or not laid out yet; the ResizeObserver draws it later */
    ui.lastW = W;
    var t = fd.t, A = fd.order, G = fd.shown;
    var narrow = W < 560, fs = narrow ? 12 : 13, lh = fs + 3;
    var gapT = narrow ? 8 : 20, gapB = narrow ? 10 : 24;
    var maxLines = 1;
    var gLines = G.map(function (c) { var l = splitLabel(ctx.banner[c].label, narrow ? 10 : 16); maxLines = Math.max(maxLines, l.length); return l; });
    var yBar = maxLines * lh + 10, capH = 8, yT = yBar + capH, flowH = narrow ? 200 : 260, yB = yT + flowH, nodeH = 8;
    var H = yB + nodeH + 2 * lh + 14;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);
    svg.setAttribute("aria-label", "Flow chart: each group's answers, sized by the group's share of respondents. The table below lists every value.");

    var shares = G.map(function (c) { return t.n_weighted ? t.n_weighted[c] : t.n_unweighted[c]; });
    var tot = shares.reduce(function (a, b) { return a + b; }, 0) || 1;
    var flows = G.map(function (c, i) {
      var row = flowRow(ctx, c), s = sum(row, A) || 1;
      return A.map(function (a) { return (shares[i] / tot) * (row[a] / s); });
    });
    var uT = W - gapT * (G.length - 1), uB = W - gapB * (A.length - 1);
    var gx = [], nx = [], x = 0;
    G.forEach(function (c, i) { var w = (shares[i] / tot) * uT; gx.push([x, x + w]); x += w + gapT; });
    x = 0;
    A.forEach(function (a, j) {
      var s = 0;
      flows.forEach(function (f) { s += f[j]; });
      nx.push([x, x + s * uB]);
      x += s * uB + gapB;
    });

    var ribs = svgEl("g", { "class": "bpcp-ribs" }, svg), caps = svgEl("g", {}, svg);
    var tc = gx.map(function (q) { return q[0]; }), bc = nx.map(function (q) { return q[0]; }), ym = (yT + yB) / 2;
    G.forEach(function (c, i) {
      var gFill = "var(--bpcp-g" + (i + 1) + ")";
      A.forEach(function (a, j) {
        var f = flows[i][j];
        if (!(f > 0)) return;
        var a0 = tc[i], a1 = a0 + f * uT, b0 = bc[j], b1 = b0 + f * uB;
        tc[i] = a1;
        bc[j] = b1;
        var fill = fd.colorMode === "group" ? gFill : answerFill(ctx, a);
        var d = "M" + r1(a0) + "," + yT + "C" + r1(a0) + "," + r1(ym) + " " + r1(b0) + "," + r1(ym) + " " + r1(b0) + "," + yB +
          "L" + r1(b1) + "," + yB + "C" + r1(b1) + "," + r1(ym) + " " + r1(a1) + "," + r1(ym) + " " + r1(a1) + "," + yT + "Z";
        var p = svgEl("path", { "class": "bpcp-fl bpcp-rib", "data-col": c, d: d, "data-tip": esc(flowSentence(ctx, c, a)) }, ribs);
        p.style.fill = fill;
        p.style.setProperty("--i", i);
        if (fd.colorMode === "answer") {
          var cp = svgEl("rect", { "class": "bpcp-fl bpcp-cap", "data-col": c, x: r1(a0), y: yBar, width: r1(a1 - a0), height: capH }, caps);
          cp.style.fill = fill;
          cp.style.setProperty("--i", i);
        }
      });
      if (fd.colorMode === "group") {
        var bar = svgEl("rect", { "class": "bpcp-fl bpcp-cap", "data-col": c, x: r1(gx[i][0]), y: yBar, width: r1(gx[i][1] - gx[i][0]), height: capH }, caps);
        bar.style.fill = gFill;
        bar.style.setProperty("--i", i);
      }
    });

    var nodes = svgEl("g", {}, svg);
    var aItems = A.map(function (a, j) {
      var n = svgEl("rect", { x: r1(nx[j][0]), y: yB, width: r1(Math.max(1, nx[j][1] - nx[j][0])), height: nodeH }, nodes);
      n.style.fill = answerFill(ctx, a);
      var cx = (nx[j][0] + nx[j][1]) / 2;
      var tx = svgEl("text", { "class": "bpcp-albl", x: r1(cx), y: yB + nodeH + lh + 3, "text-anchor": "middle" }, svg);
      tx.style.fontSize = fs + "px";
      splitLabel(t.answers[a].label, 12).forEach(function (ln, li) {
        svgEl("tspan", { x: r1(cx), dy: li ? lh : 0 }, tx).textContent = ln;
      });
      return { el: tx, cx: cx };
    });
    spreadLabels(aItems, W, 8);

    var gItems = G.map(function (c, i) {
      var cx = (gx[i][0] + gx[i][1]) / 2, hw = Math.max(gx[i][1] - gx[i][0], 32);
      var row = flowRow(ctx, c);
      var grp = svgEl("g", {
        "class": "bpcp-grp", tabindex: 0, role: "button", "data-col": c, "aria-pressed": String(ctx.state.sel === c),
        "aria-label": ctx.banner[c].label + ": " + A.map(function (a) { return pct(row[a]) + " " + t.answers[a].label; }).join(", ")
      }, svg);
      svgEl("rect", { "class": "bpcp-hit", x: r1(cx - hw / 2), y: 0, width: r1(hw), height: yT + 6 }, grp);
      svgEl("rect", { "class": "bpcp-ring", x: r1(gx[i][0] - 3), y: yBar - 3, width: r1(gx[i][1] - gx[i][0] + 6), height: capH + 6, rx: 3 }, grp);
      var tx = svgEl("text", { "class": "bpcp-glbl", x: r1(cx), y: yBar - 8 - (gLines[i].length - 1) * lh, "text-anchor": "middle" }, grp);
      tx.style.fontSize = fs + "px";
      gLines[i].forEach(function (ln, li) { svgEl("tspan", { x: r1(cx), dy: li ? lh : 0 }, tx).textContent = ln; });
      grp.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flowSelect(ctx, ctx.state.sel === c ? -1 : c); }
      });
      return { el: tx, cx: cx };
    });
    spreadLabels(gItems, W, 8);
    flowSelect(ctx, ctx.state.sel);

    if (animate && !reduced()) {
      svg.classList.add("bpcp-enter");
      void svg.getBoundingClientRect();
      requestAnimationFrame(function () { svg.classList.remove("bpcp-enter"); });
    }
  }

  var flow = {
    render: function (ctx, animate) {
      var cfg = ctx.cfg, st = ctx.state;
      if (st.item == null) st.item = cfg.table || 0;
      if (!st.color) st.color = cfg.color || "group";
      if (st.sel == null) st.sel = -1;
      if (!ctx.flowUI) buildFlowUI(ctx);
      var t = ctx.q.tables[st.item];
      var cols = ctx.colsFor(st.dim);
      var shown = cols.filter(function (c) { return t.n_unweighted[c] >= ctx.minN; });
      var dropped = cols.filter(function (c) { return t.n_unweighted[c] < ctx.minN; });
      var many = shown.length > GROUP_HUES;
      if (shown.indexOf(st.sel) < 0) st.sel = -1;
      ctx.flowData = { t: t, order: cfg.order || t.answers.map(function (a, i) { return i; }),
                       shown: shown, dropped: dropped, colorMode: many ? "answer" : st.color };
      ctx.flowUI.seg.querySelectorAll("button").forEach(function (b) {
        b.setAttribute("aria-pressed", String(b.dataset.color === ctx.flowData.colorMode));
        b.disabled = many && b.dataset.color === "group";
        b.title = b.disabled ? "More than " + GROUP_HUES + " groups: colored by answer" : "";
      });
      setLegend(ctx, []);
      ctx.legend.hidden = true;
      drawFlow(ctx, animate);
      flowReadout(ctx);
      var notes = ["Bar widths show each group's weighted share of respondents."];
      if (dropped.length) notes.push("Not shown, fewer than " + ctx.minN + " respondents: " +
        dropped.map(function (c) { return ctx.banner[c].label + " (n = " + fmtN(t.n_unweighted[c]) + ")"; }).join(", ") + ".");
      setFoot(ctx, t.n_unweighted[0], notes.join(" "));
    },
    intro: function (ctx) {
      var svg = ctx.flowUI.svg;
      svg.classList.add("bpcp-enter");
      void svg.getBoundingClientRect();
      requestAnimationFrame(function () { svg.classList.remove("bpcp-enter"); });
    },
    table: function (ctx) {
      var fd = ctx.flowData, t = fd.t;
      var head = ["Group"].concat(fd.order.map(function (a) { return t.answers[a].label; }), ["n"]);
      var rows = [0].concat(fd.shown, fd.dropped).map(function (c) {
        var small = t.n_unweighted[c] < ctx.minN;
        return [c === 0 ? "All respondents" : ctx.banner[c].label]
          .concat(fd.order.map(function (a) { return small ? "—" : pct(t.answers[a].values[c]); }), [fmtN(t.n_unweighted[c])]);
      });
      return { head: head, rows: rows };
    }
  };

  /* ---------- view: donut (parts of a whole, one group at a time) ----------
   * For a single-answer question whose answers add to 100% (Q22). The team asked
   * for something other than bars here (November 30). Segments run clockwise from
   * 12 o'clock in cfg.order; each answer keeps its color whatever group is picked.
   *
   * cfg: order (answer indices), colors ({answer: token}), lead (answer shown in
   *      the middle; default the first in order), leadSays ("say human skills").
   * A label written "Name (e.g. examples)" shows the examples on a second line.
   */
  var DONUT_R = 78, DONUT_C = 2 * Math.PI * DONUT_R, DONUT_GAP = 2.5;

  function donutSpec(ctx) {
    var t = ctx.q.tables[0], cfg = ctx.cfg;
    var order = cfg.order || t.answers.map(function (a, i) { return i; });
    return { t: t, order: order, lead: cfg.lead != null ? cfg.lead : order[0] };
  }
  function donutLabel(label) {
    var m = /^(.*?)\s*\((e\.g\.[^)]*)\)\s*$/.exec(label);
    return m ? { name: m[1], ex: m[2] } : { name: label, ex: "" };
  }
  function drawDonut(ctx, from0) {
    var sp = donutSpec(ctx), g = ctx.state.group, d = ctx.donut, at = 0;
    d.segs.forEach(function (c, j) {
      var v = sp.t.answers[sp.order[j]].values[g] || 0, len = v * DONUT_C;
      var vis = Math.max(0, len - (len > DONUT_GAP * 2 ? DONUT_GAP : 0));
      c.style.strokeDasharray = from0 ? "0 " + DONUT_C : r1(vis) + " " + r1(DONUT_C);
      c.style.strokeDashoffset = from0 ? "0" : String(r1(-at));
      at += len;
    });
  }

  var donut = {
    oneGroup: true,
    render: function (ctx, animate) {
      var cfg = ctx.cfg, g = ctx.state.group, sp = donutSpec(ctx), t = sp.t;
      if (!ctx.donut) {
        var wrap = h("div", "bpcp-donut");
        var fig = h("div", "bpcp-donut-fig");
        var svg = svgEl("svg", { viewBox: "0 0 200 200", role: "img", "class": "bpcp-donut-svg" });
        svgEl("circle", { cx: 100, cy: 100, r: DONUT_R, "class": "bpcp-donut-track" }, svg);
        var segs = sp.order.map(function (a) {
          var c = svgEl("circle", { cx: 100, cy: 100, r: DONUT_R, "class": "bpcp-dseg", transform: "rotate(-90 100 100)" }, svg);
          c.style.stroke = answerFill(ctx, a);
          return c;
        });
        fig.appendChild(svg);
        fig.appendChild(h("div", "bpcp-donut-mid", '<div class="bpcp-big" aria-live="polite"></div><p class="bpcp-says"></p>'));
        var list = h("ul", "bpcp-dlist");
        wrap.appendChild(fig);
        wrap.appendChild(list);
        ctx.plot.innerHTML = "";
        ctx.plot.appendChild(wrap);
        ctx.donut = { svg: svg, segs: segs, list: list, mid: fig.querySelector(".bpcp-donut-mid") };
        drawDonut(ctx, true);
      }
      setLegend(ctx, []);
      ctx.legend.hidden = true;
      var gLabel = g === 0 ? "All respondents" : ctx.banner[g].label;
      var row = t.answers.map(function (a) { return a.values[g] || 0; });
      ctx.donut.segs.forEach(function (c, j) {
        var a = sp.order[j];
        c.setAttribute("data-tip", "<b>" + pct(row[a]) + "</b> " + esc(donutLabel(t.answers[a].label).name) + "<br>" + esc(gLabel));
      });
      ctx.donut.mid.querySelector(".bpcp-big").textContent = pct(row[sp.lead]);
      ctx.donut.mid.querySelector(".bpcp-says").textContent = cfg.leadSays || donutLabel(t.answers[sp.lead].label).name;
      ctx.donut.list.innerHTML = sp.order.map(function (a) {
        var lb = donutLabel(t.answers[a].label);
        var cmp = g === 0 ? "" : '<span class="bpcp-dall">All: ' + pct(t.answers[a].values[0]) + "</span>";
        return '<li><span class="bpcp-sw c-' + ((cfg.colors || {})[a] || "mid") + '"></span>' +
          '<span class="bpcp-dname">' + esc(lb.name) + (lb.ex ? '<small>' + esc(lb.ex) + "</small>" : "") + "</span>" +
          '<span class="bpcp-dval">' + pct(row[a]) + cmp + "</span></li>";
      }).join("");
      ctx.donut.svg.setAttribute("aria-label", gLabel + ": " + sp.order.map(function (a) {
        return pct(row[a]) + " " + donutLabel(t.answers[a].label).name; }).join(", "));
      if (!ctx.played && !reduced()) drawDonut(ctx, true); else drawDonut(ctx, false);
      setFoot(ctx, t.n_unweighted[g]);
    },
    intro: function (ctx) {
      drawDonut(ctx, true);
      void ctx.donut.svg.getBoundingClientRect();
      requestAnimationFrame(function () { drawDonut(ctx, false); });
    },
    settle: function (ctx) { drawDonut(ctx, false); },
    table: function (ctx) {
      var sp = donutSpec(ctx), t = sp.t;
      var head = ["Group"].concat(sp.order.map(function (a) { return donutLabel(t.answers[a].label).name; }), ["n"]);
      var rows = [0].concat(ctx.colsFor(ctx.state.dim)).map(function (col) {
        var small = t.n_unweighted[col] < ctx.minN;
        return [col === 0 ? "All respondents" : ctx.banner[col].label]
          .concat(sp.order.map(function (a) { return small ? "—" : pct(t.answers[a].values[col]); }), [fmtN(t.n_unweighted[col])]);
      });
      return { head: head, rows: rows };
    }
  };

  var VIEWS = { stack: stack, rank: rank, hero: hero, flow: flow, donut: donut };

  /* ---------- scrollytelling ----------
   * A sticky stage beside (or, in a narrow column, above) a list of text steps.
   * As each step crosses the middle of the screen, the stage redraws.
   * It runs in the page, never in an iframe, so the page's own scroll drives it.
   *
   * Stage modes, one per step:
   *   dots       100 squares (1% each); `table` + `ans` fills a share in `color`
   *   bars       ranked bars for one question (`q`, `table`, `top`, `hide`, `color`)
   *   partition  100 squares split across a question's answers (`colors`, `order`)
   *
   * Step text is a template: {pct} the highlighted share, {n} the step's base,
   * {top1} / {top1pct} the leading answer, {pct:2} answer 2's share.
   * Every number a reader needs is in the text, so the story reads without the graphic.
   */

  function largestRemainder(vals, total) {
    var raw = vals.map(function (v) { return v * total; });
    var out = raw.map(Math.floor);
    var left = total - out.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (r, i) { return { i: i, f: r - Math.floor(r) }; })
      .sort(function (a, b) { return b.f - a.f; })
      .slice(0, Math.max(0, left)).forEach(function (o) { out[o.i] += 1; });
    return out;
  }

  function stepFacts(data, s) {
    var q = data.questions[s.q], t = q.tables[s.table || 0];
    var vals = t.answers.map(function (a) { return a.values[0] || 0; });
    var hide = s.hide || [];
    var ranked = vals.map(function (v, i) { return i; }).filter(function (i) { return hide.indexOf(i) < 0; })
      .sort(function (a, b) { return vals[b] - vals[a]; });
    return { q: q, t: t, vals: vals, ranked: ranked, n: t.n_unweighted[0],
             pct: s.ans != null ? vals[s.ans] : null };
  }

  function fillText(tpl, f) {
    return tpl.replace(/\{(\w+)(?::(\d+))?\}/g, function (m, key, arg) {
      if (key === "pct") return pct(arg != null ? f.vals[+arg] : f.pct);
      if (key === "n") return fmtN(f.n);
      if (key === "top1") return f.t.answers[f.ranked[0]].label;
      if (key === "top1pct") return pct(f.vals[f.ranked[0]]);
      return m;
    });
  }

  function mountScrolly(root, cfg, data) {
    data = data || window.BPCP_DATA;
    root.classList.add("bpcp", "bpcp-scrolly");
    root.innerHTML = "";
    var steps = cfg.steps.map(function (s) { return { s: s, f: stepFacts(data, s) }; });

    var grid = h("div", "bpcp-sc-grid");
    var stage = h("div", "bpcp-sc-stage");
    stage.setAttribute("aria-hidden", "true");  /* the step text carries every number */
    stage.innerHTML =
      '<p class="bpcp-eyebrow bpcp-sc-label"></p>' +
      '<div class="bpcp-sc-views"><div class="bpcp-sc-dots"></div><div class="bpcp-sc-bars bpcp-rank"></div></div>' +
      '<ul class="bpcp-legend bpcp-sc-legend"></ul>';
    var dots = stage.querySelector(".bpcp-sc-dots");
    for (var i = 0; i < 100; i++) dots.appendChild(h("span", "bpcp-sc-dot"));
    var list = h("ol", "bpcp-sc-steps");
    steps.forEach(function (st, k) {
      var li = h("li", "bpcp-sc-step");
      li.dataset.i = k;
      li.innerHTML = '<div class="bpcp-sc-card">' + (st.s.kicker ? '<p class="bpcp-eyebrow">' + esc(st.s.kicker) + "</p>" : "") +
        "<p>" + esc(fillText(st.s.text, st.f)) + "</p></div>";
      list.appendChild(li);
    });
    grid.appendChild(stage);
    grid.appendChild(list);
    root.appendChild(grid);

    /* a plain table of every figure in the story, for screen readers and skimmers */
    var det = h("details", "bpcp-table bpcp-sc-table");
    det.appendChild(h("summary", null, "Show the numbers"));
    det.addEventListener("toggle", function () { if (det.open) track(ctx, "numbers_open"); });
    var rows = [];
    steps.forEach(function (st) {
      var s = st.s, f = st.f;
      if (s.mode === "dots") rows.push([f.t.item || f.q.title, pct(f.pct), fmtN(f.n)]);
      else f.ranked.forEach(function (i) { rows.push([f.q.id + ": " + f.t.answers[i].label, pct(f.vals[i]), fmtN(f.n)]); });
    });
    det.innerHTML += '<div class="bpcp-scroll"><table><thead><tr><th scope="col">Answer</th><th scope="col">Share</th><th scope="col">n</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><th scope="row">' + esc(r[0]) + "</th><td>" + r[1] + "</td><td>" + r[2] + "</td></tr>"; }).join("") +
      "</tbody></table></div>";
    root.appendChild(det);
    root.appendChild(h("p", "bpcp-foot", "<span>" + esc(cfg.source || "Source: PF Global poll for the Bipartisan Policy Center. PLACEHOLDER DATA.") + "</span>"));

    var ctx = { root: root, cfg: cfg, stage: stage, dots: dots, steps: steps, list: list, cur: -1, stepsSeen: {} };
    assignId(ctx);
    root.__bpcpScrolly = ctx;
    setStep(ctx, 0);

    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          var k = +en.target.dataset.i;
          setStep(ctx, k);
          /* each step counts once per page view, so the last step reached reads as scroll depth through the story */
          if (!ctx.stepsSeen[k]) { ctx.stepsSeen[k] = true; track(ctx, "story_step", { poll_step: k + 1, poll_steps: ctx.steps.length }); }
        });
      }, { rootMargin: "-48% 0px -48% 0px" });  /* a step is current while it crosses the screen's middle */
      list.querySelectorAll(".bpcp-sc-step").forEach(function (li) { io.observe(li); });
    }
    return ctx;
  }

  function setStep(ctx, k) {
    if (k === ctx.cur) return;
    ctx.cur = k;
    var s = ctx.steps[k].s, f = ctx.steps[k].f, stage = ctx.stage;
    ctx.list.querySelectorAll(".bpcp-sc-step").forEach(function (li) {
      li.classList.toggle("is-current", +li.dataset.i === k);
    });
    stage.querySelector(".bpcp-sc-label").textContent = fillText(s.label || "", f);
    var legend = stage.querySelector(".bpcp-sc-legend");
    var cells = ctx.dots.children;
    var mode = s.mode === "bars" ? "bars" : "dots";
    stage.dataset.mode = mode;

    if (s.mode === "dots") {
      var on = Math.round((f.pct || 0) * 100);
      Array.prototype.forEach.call(cells, function (c, i) {
        c.className = "bpcp-sc-dot" + (i < on ? " c-" + (s.color || "p1") : "");
        c.style.transitionDelay = (reduced() ? 0 : i * 6) + "ms";
      });
      legend.innerHTML = on ? '<li><span class="bpcp-sw c-' + (s.color || "p1") + '"></span>' + esc(s.legend || "") + "</li>" +
        '<li><span class="bpcp-sw bpcp-sw-off"></span>Everyone else</li>' : '<li><span class="bpcp-sw bpcp-sw-off"></span>Each square is 1% of respondents</li>';
    } else if (s.mode === "partition") {
      var order = s.order || f.vals.map(function (v, i) { return i; });
      var counts = largestRemainder(order.map(function (i) { return f.vals[i]; }), 100);
      var flat = [];
      order.forEach(function (a, j) { for (var c = 0; c < counts[j]; c++) flat.push(a); });
      Array.prototype.forEach.call(cells, function (c, i) {
        var a = flat[i];
        c.className = "bpcp-sc-dot" + (a != null ? " c-" + (s.colors[a] || "mid") : "");
        c.style.transitionDelay = (reduced() ? 0 : i * 6) + "ms";
      });
      legend.innerHTML = order.map(function (a) {
        return '<li><span class="bpcp-sw c-' + (s.colors[a] || "mid") + '"></span>' + esc((s.short || {})[a] || f.t.answers[a].label) + "</li>";
      }).join("");
    } else {
      var bars = stage.querySelector(".bpcp-sc-bars");
      var top = f.ranked.slice(0, s.top || 5);
      var max = Math.min(1, Math.ceil(f.vals[top[0]] * 10) / 10) || 1;
      bars.innerHTML = top.map(function (i, j) {
        return '<div class="bpcp-rrow"><div class="bpcp-rlabel">' + esc(f.t.answers[i].label) + "</div>" +
          '<div class="bpcp-rbar"><div class="bpcp-rtrack"><div class="bpcp-rfill c-' + (s.color || "p1") + '" style="width:0;--i:' + j + '"></div></div>' +
          '<div class="bpcp-rval">' + pct(f.vals[i]) + "</div></div></div>";
      }).join("");
      var fills = bars.querySelectorAll(".bpcp-rfill");
      void bars.offsetWidth;
      requestAnimationFrame(function () {
        fills.forEach(function (el, j) { el.style.width = (f.vals[top[j]] / max * 100).toFixed(2) + "%"; });
      });
      legend.innerHTML = "";
    }
  }

  /* ---------- analytics ----------
   * Every interaction pushes one "poll_interaction" event to the GTM
   * dataLayer (GA4 picks it up through a Custom Event trigger) and the same
   * name to Microsoft Clarity as a custom event, so session recordings and
   * heatmaps can be filtered to people who used a chart. Nothing here sends
   * data anywhere by itself: with no GTM or Clarity on the page it is inert.
   *
   *   poll_action    view, filter_dim, filter_group, expand, collapse,
   *                  numbers_open, flow_color, flow_item, story_step,
   *                  use_open, download_image, download_data,
   *                  copy_citation, copy_link, arrive_by_link
   *   poll_chart     the chart's anchor id (poll-q41), unique on the page
   *   poll_question  Q41 (or "story" for the scrolling section)
   *   poll_view      stack, rank, hero, flow, scrolly
   *   poll_dim / poll_group   the breakdown and group showing at the time
   */
  function track(ctx, action, extra) {
    var cfg = ctx.cfg || {}, st = ctx.state || {};
    var d = {
      event: "poll_interaction",
      poll_action: action,
      poll_chart: ctx.root ? ctx.root.id : "",
      poll_question: ctx.q ? ctx.q.id : "story",
      poll_view: cfg.view || "stack"
    };
    if (st.dim) d.poll_dim = st.dim;
    if (ctx.banner) {
      var col = st.sel != null ? st.sel : st.group;
      d.poll_group = col > 0 ? ctx.banner[col].label : "All respondents";
    }
    if (extra) Object.keys(extra).forEach(function (k) { d[k] = extra[k]; });
    try { (window.dataLayer = window.dataLayer || []).push(d); } catch (e) { /* never break the chart */ }
    try {
      if (typeof window.clarity === "function") {
        window.clarity("event", "poll_" + action);
        if (action !== "view") window.clarity("set", "poll_engaged", "yes");
        if (/^(download|copy)_/.test(action)) window.clarity("set", "poll_reuse", action);
      }
    } catch (e) { /* ignore */ }
    if (typeof window.BPCP_ON_TRACK === "function") window.BPCP_ON_TRACK(d);
  }

  /* ---------- anchors ----------
   * Each card gets a stable id (poll-q41, or cfg.id) so a link can land on
   * one chart. scroll-margin in the CSS clears the theme's sticky header.
   */
  var usedIds = {};
  function assignId(ctx) {
    var root = ctx.root;
    if (root.id) { usedIds[root.id] = true; return; }
    var base = ctx.cfg.id || (ctx.q ? "poll-" + ctx.q.id.toLowerCase() : "poll-story");
    var id = base, k = 2;
    while (usedIds[id] || document.getElementById(id)) id = base + "-" + k++;
    usedIds[id] = true;
    root.id = id;
    if (location.hash === "#" + id) {
      setTimeout(function () { root.scrollIntoView({ block: "start" }); track(ctx, "arrive_by_link"); }, 60);
    }
  }
  function chartUrl(ctx) {
    var u = ctx.cfg.url || (location.origin + location.pathname);
    return u.split("#")[0] + "#" + ctx.root.id;
  }

  /* ---------- citation ---------- */
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var MON3 = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  function fieldDates(raw) {
    /* PF writes "12 Nov 2026 - 18 Nov 2026"; the house style is "November 12-18, 2026" */
    var m = /^(\d+) (\w{3}) (\d{4}) - (\d+) (\w{3}) (\d{4})$/.exec(String(raw || "").trim());
    if (!m || !(m[2] in MON3) || !(m[5] in MON3)) return null;
    var a = MONTHS[MON3[m[2]]], b = MONTHS[MON3[m[5]]];
    if (m[3] !== m[6]) return a + " " + m[1] + ", " + m[3] + "\u2013" + b + " " + m[4] + ", " + m[6];
    return a === b ? a + " " + m[1] + "\u2013" + m[4] + ", " + m[3] : a + " " + m[1] + "\u2013" + b + " " + m[4] + ", " + m[3];
  }
  function pageTitle() {
    var og = document.querySelector('meta[property="og:title"]');
    var t = (og && og.content) || document.title || "";
    return t.split(/\s+[|\u2013\u2014-]\s+/)[0].trim();
  }
  function pageDate(cfg) {
    if (cfg.citeDate) return cfg.citeDate;
    var m = document.querySelector('meta[property="article:published_time"]');
    var d = m && m.content ? new Date(m.content) : null;
    return d && !isNaN(d) ? MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear() : "";
  }
  /* Chicago style, with the house "Available at:" line for online sources */
  function citation(ctx) {
    var cfg = ctx.cfg, meta = (ctx.data && ctx.data.meta) || {};
    var qt = ctx.q ? (cfg.title || ctx.q.title.replace(/^Q\d+\.\s*/, "")) : "";
    /* Chicago: closing punctuation goes inside the quotation marks */
    var qText = ctx.q ? "Question " + ctx.q.id.replace(/^Q/, "") + ": \u201c" + qt + (/[.?!]$/.test(qt) ? "" : ".") + "\u201d" : "";
    var dates = fieldDates(meta.fieldwork);
    var survey = "Survey of " + (meta["sample size"] ? fmtN(meta["sample size"]) + " " : "") +
      (meta["population represented"] ? meta["population represented"].replace(/^US /, "U.S. ").replace("working age", "working-age") : "adults") +
      " conducted by PF Global for the Bipartisan Policy Center" + (dates ? ", " + dates : "") + ".";
    var parts = ["Bipartisan Policy Center. \u201c" + (cfg.citeTitle || pageTitle()) + ".\u201d"];
    var date = pageDate(cfg);
    if (date) parts.push(date + ".");
    if (qText) parts.push(qText);
    parts.push(survey);
    parts.push("Available at: " + chartUrl(ctx));
    return parts.join(" ");
  }

  /* ---------- data (CSV) ----------
   * The whole question, every breakdown it has, not just the group on
   * screen. Groups under the reporting floor are blank, as on the page.
   */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvFor(ctx) {
    var q = ctx.q, banner = ctx.banner;
    var cols = [0];
    ctx.dims.forEach(function (d) { cols = cols.concat(ctx.colsFor(d)); });
    var out = [["question", "item", "answer", "breakdown", "group", "percent", "n_unweighted"]];
    var title = q.title.replace(/^Q\d+\.\s*/, "");
    q.tables.forEach(function (t) {
      t.answers.forEach(function (a) {
        cols.forEach(function (col) {
          var n = t.n_unweighted[col] || 0;
          var ok = col === 0 || n >= ctx.minN;
          var v = a.values[col];
          out.push([q.id + ". " + title, t.item || "", a.label, col === 0 ? "All respondents" : banner[col].dim,
                    col === 0 ? "All respondents" : banner[col].label, ok && v != null ? (v * 100).toFixed(1) : "", ok ? n : ""]);
        });
      });
    });
    var meta = (ctx.data && ctx.data.meta) || {};
    var note = (ctx.cfg.source || "Source: PF Global poll for the Bipartisan Policy Center.") +
      " Percentages are weighted. Groups with fewer than " + ctx.minN + " respondents are left blank." +
      (meta.fieldwork ? " Fieldwork: " + (fieldDates(meta.fieldwork) || meta.fieldwork) + "." : "") + " " + chartUrl(ctx);
    return out.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n\r\n" + csvCell(note) + "\r\n";
  }
  function fileStem(ctx) {
    return "bpc-ai-workforce-poll-" + ctx.q.id.toLowerCase();
  }

  function saveBlob(blob, name) {
    /* a host page that can't download (the workbench artifact) shows the file instead */
    if (typeof window.BPCP_ON_FILE === "function") { window.BPCP_ON_FILE(blob, name); return; }
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function copyText(text, done) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
      done(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    else fallback();
  }

  /* ---------- "Use this chart" menu ----------
   * cfg.use: false hides it. Image needs the view's image() method (every
   * view has one); data, citation, and link work for every card.
   */
  function addUse(ctx) {
    if (ctx.cfg.use === false) return;
    /* the reuse line: cfg.credit, else the data file's meta.credit, else the default */
    var credit = ctx.cfg.credit || ((ctx.data && ctx.data.meta) || {}).credit ||
      "Free to use with credit to the Bipartisan Policy Center and PF Global.";
    var det = h("details", "bpcp-use");
    det.innerHTML = '<summary>' + icon("share") + "<span>Use this chart</span></summary>" +
      '<div class="bpcp-use-menu"><p class="bpcp-use-lead">' + esc(credit) + '</p>' +
      '<div class="bpcp-use-btns"></div><p class="bpcp-use-msg" aria-live="polite"></p>' +
      '<p class="bpcp-use-cite"></p></div>';
    var btns = det.querySelector(".bpcp-use-btns"), msg = det.querySelector(".bpcp-use-msg");
    var citeBox = det.querySelector(".bpcp-use-cite");
    function say(t) { msg.textContent = t; }
    function add(ic, label, fn) {
      var b = h("button", "bpcp-btn bpcp-use-btn", icon(ic) + "<span>" + label + "</span>");
      b.type = "button";
      b.addEventListener("click", fn);
      btns.appendChild(b);
    }
    if (ctx.view.image && window.HTMLCanvasElement) {
      add("download", "Download image", function () {
        var go = function () { saveImage(ctx); say("Image saved as a PNG with the source line on it."); track(ctx, "download_image"); };
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
      });
    }
    add("table", "Download data (CSV)", function () {
      saveBlob(new Blob(["\ufeff" + csvFor(ctx)], { type: "text/csv;charset=utf-8" }), fileStem(ctx) + ".csv");
      say("Data saved: every group for this question.");
      track(ctx, "download_data");
    });
    add("quote", "Copy citation", function () {
      var c = citation(ctx);
      citeBox.textContent = c;
      copyText(c, function (ok) { say(ok ? "Citation copied." : "Select the citation below to copy it."); });
      track(ctx, "copy_citation");
    });
    add("link", "Copy link to this chart", function () {
      var u = chartUrl(ctx);
      copyText(u, function (ok) { say(ok ? "Link copied: " + u : "Link: " + u); });
      track(ctx, "copy_link");
    });
    det.addEventListener("toggle", function () { if (det.open) track(ctx, "use_open"); });
    ctx.card.insertBefore(det, ctx.foot);  /* right under the chart, above the notes */
  }

  /* ---------- image specs for each view ----------
   * Drawn from the data, not the page, so it works the same everywhere. A
   * row is either a single bar ({value, text, tick, color}) or a 100% stack
   * ({segs: [{v, color}], sideText}). The PNG keeps the question, the group
   * shown, the base and n, the source line, and the chart's address.
   */
  function imgNotes(ctx, n, t) {
    var notes = [];
    if (ctx.q.kind === "multi") notes.push("Respondents could choose more than one answer, so totals add to more than 100%.");
    notes.push("Asked of: " + baseLabel((t || ctx.q.tables[0]).base) + "." + (n != null ? " n = " + fmtN(n) + " (unweighted)." : ""));
    notes.push(ctx.cfg.source || "Source: PF Global poll for the Bipartisan Policy Center. PLACEHOLDER DATA.");
    return notes;
  }
  function imgHead(ctx) {
    return {
      eyebrow: "Question " + ctx.q.id.replace(/^Q/, "") + " \u00b7 " + baseLabel(ctx.q.tables[0].base),
      title: ctx.cfg.title || ctx.q.title.replace(/^Q\d+\.\s*/, "")
    };
  }
  function groupSlug(label) { return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

  stack.image = function (ctx) {
    var sp = stackSpec(ctx), t0 = ctx.q.tables[0], rows = stackRows(ctx), items = ctx.cfg.rows === "items";
    var g = items ? ctx.state.group : 0;
    var gLabel = g ? ctx.banner[g].label : "All respondents";
    var legend = sp.visual.map(function (a) { return { label: t0.answers[a].label, color: sp.colors[a] || "s3" }; });
    if (sp.side.length) legend.push({ label: sp.side.map(function (a) { return t0.answers[a].label; }).join(", ") + " (right)", color: "dk" });
    var spec = imgHead(ctx);
    spec.group = items ? gLabel : "By " + dimLabel(ctx.state.dim).toLowerCase();
    spec.legend = legend;
    spec.rows = rows.map(function (r) {
      if (r.small) return { label: r.label, note: tooFewText(r.n) };
      return { label: r.label, strong: r.total,
               segs: sp.visual.map(function (a) { return { v: r.values[a] || 0, color: sp.colors[a] || "s3" }; }),
               sideText: sp.side.length ? pct(sum(r.values, sp.side)) : null };
    });
    spec.notes = imgNotes(ctx, items ? t0.n_unweighted[g] : t0.n_unweighted[0]);
    if (items) {  /* an item asked of a narrower group (Q41's "keeping my current role") gets its own n */
      rows.forEach(function (r) { if (r.n !== t0.n_unweighted[g]) spec.notes.splice(spec.notes.length - 1, 0, r.label + ": n = " + fmtN(r.n) + "."); });
    }
    spec.file = fileStem(ctx) + (items ? "-" + groupSlug(gLabel) : "-by-" + groupSlug(dimLabel(ctx.state.dim)));
    return spec;
  };

  hero.image = function (ctx) {
    var g = ctx.state.group, gLabel = g ? ctx.banner[g].label : "All respondents";
    var spec = imgHead(ctx), parts = heroParts(ctx);
    spec.group = gLabel;
    spec.max = 1;
    spec.big = true;
    spec.rows = parts.map(function (part) {
      var v = heroValue(ctx, g, part);
      var says = String(part.says || part.label || "").replace(/\.$/, "");
      return { label: says.charAt(0).toUpperCase() + says.slice(1), value: v, text: pct(v),
               tick: g ? heroValue(ctx, 0, part) : null };
    });
    spec.tickLabel = g ? "All respondents" : null;
    var t = ctx.q.tables[parts[0].table || 0];
    spec.notes = imgNotes(ctx, t.n_unweighted[g], t);
    spec.file = fileStem(ctx) + "-" + groupSlug(gLabel);
    return spec;
  };

  flow.image = function (ctx) {
    var col = ctx.state.sel == null ? -1 : ctx.state.sel, fd = ctx.flowData, row = flowRow(ctx, col);
    var t = ctx.q.tables[ctx.state.item || 0];
    var gLabel = col < 0 ? "All respondents" : ctx.banner[col].label;
    var spec = imgHead(ctx);
    if (t.item) spec.title += " " + t.item;
    spec.group = gLabel;
    spec.max = Math.min(1, Math.ceil(Math.max.apply(null, fd.order.map(function (a) { return row[a] || 0; })) * 10) / 10) || 1;
    spec.rows = fd.order.map(function (a) {
      return { label: t.answers[a].label, value: row[a] || 0, text: pct(row[a] || 0), color: (ctx.cfg.colors || {})[a] || "mid" };
    });
    spec.notes = imgNotes(ctx, t.n_unweighted[col < 0 ? 0 : col], t);
    spec.file = fileStem(ctx) + (t.item ? "-" + groupSlug(t.item).slice(0, 40) : "") + "-" + groupSlug(gLabel);
    return spec;
  };

  donut.image = function (ctx) {
    var sp = donutSpec(ctx), g = ctx.state.group, t = sp.t;
    var gLabel = g ? ctx.banner[g].label : "All respondents";
    var spec = imgHead(ctx);
    spec.group = gLabel;
    var vals = sp.order.map(function (a) { return t.answers[a].values[g] || 0; });
    spec.max = Math.min(1, Math.ceil(Math.max.apply(null, vals) * 10) / 10) || 1;
    spec.rows = sp.order.map(function (a, j) {
      return { label: donutLabel(t.answers[a].label).name, value: vals[j], text: pct(vals[j]), color: (ctx.cfg.colors || {})[a] || "mid" };
    });
    spec.notes = imgNotes(ctx, t.n_unweighted[g], t);
    spec.file = fileStem(ctx) + "-" + groupSlug(gLabel);
    return spec;
  };

  function wrapText(c, text, maxW) {
    var words = String(text).split(/\s+/), lines = [], line = "";
    words.forEach(function (w) {
      var test = line ? line + " " + w : w;
      if (c.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    });
    if (line) lines.push(line);
    return lines;
  }

  function cssVar(ctx, name) { return getComputedStyle(ctx.root).getPropertyValue(name).trim(); }

  function saveImage(ctx) {
    var spec = ctx.view.image(ctx);
    var W = 1200, PAD = 56;
    var sans = cssVar(ctx, "--bpcp-sans") || "Arial, sans-serif";
    var serif = cssVar(ctx, "--bpcp-serif") || "Georgia, serif";
    var ink = cssVar(ctx, "--bpcp-ink") || "#16202b", muted = cssVar(ctx, "--bpcp-muted") || "#566372";
    var bar = cssVar(ctx, "--bpcp-bar") || "#2f6299", track0 = cssVar(ctx, "--bpcp-track") || "#eef1f4";
    var navy = cssVar(ctx, "--bpcp-navy") || "#1f476c";
    var dk = cssVar(ctx, "--bpcp-dk") || "#8d97a1", dkBg = cssVar(ctx, "--bpcp-dk-bg") || "#eef1f4";
    var WHITE_INK = { dem: 1, rep: 1, nei: 1 };
    function fill(tok) { return tok ? (cssVar(ctx, "--bpcp-" + tok) || bar) : bar; }
    function inkOn(tok) { return WHITE_INK[tok] ? "#ffffff" : (cssVar(ctx, "--bpcp-" + tok + "-ink") || ink); }
    var cv = document.createElement("canvas"), c = cv.getContext("2d");
    var stacked = spec.rows.some(function (r) { return r.segs; });
    var labelW = spec.big ? 520 : (stacked ? 300 : 430), sideW = stacked ? 90 : 0, valW = stacked ? 0 : 80;
    var barX = PAD + labelW + 24, barW = W - PAD - valW - sideW - barX;
    var url = chartUrlSafe(ctx);

    function hatch(x, y, w, hgt) {
      c.fillStyle = dkBg; c.fillRect(x, y, w, hgt);
      c.save(); c.beginPath(); c.rect(x, y, w, hgt); c.clip();
      c.strokeStyle = dk; c.lineWidth = 2;
      for (var k = -hgt; k < w; k += 8) { c.beginPath(); c.moveTo(x + k, y + hgt); c.lineTo(x + k + hgt, y); c.stroke(); }
      c.restore();
    }
    function swatch(tok, x, y) { if (tok === "dk") hatch(x, y, 18, 18); else { c.fillStyle = fill(tok); c.fillRect(x, y, 18, 18); } }

    // measure pass, then draw pass, so the canvas is exactly as tall as the content
    function layout(draw) {
      var y = PAD;
      c.textBaseline = "top"; c.textAlign = "left";
      c.font = "600 20px " + sans;
      wrapText(c, spec.eyebrow.toUpperCase(), W - 2 * PAD).forEach(function (l) { if (draw) { c.fillStyle = muted; c.fillText(l, PAD, y); } y += 27; });
      y += 7;
      c.font = "700 34px " + serif;
      wrapText(c, spec.title, W - 2 * PAD).forEach(function (l) { if (draw) { c.fillStyle = ink; c.fillText(l, PAD, y); } y += 44; });
      y += 10;
      c.font = "600 22px " + sans;
      if (draw) { c.fillStyle = ink; c.fillText(spec.group, PAD, y + 2); }
      y += 38;
      if (spec.legend) {
        c.font = "400 19px " + sans;
        var x = PAD;
        spec.legend.forEach(function (it) {
          var w = 28 + c.measureText(it.label).width + 24;
          if (x + w > W - PAD) { x = PAD; y += 30; }
          if (draw) { swatch(it.color, x, y + 2); c.fillStyle = ink; c.fillText(it.label, x + 26, y + 1); }
          x += w;
        });
        y += 40;
      } else if (spec.tickLabel) {
        c.font = "400 19px " + sans;
        if (draw) {
          c.fillStyle = bar; c.fillRect(PAD, y + 2, 18, 18);
          c.fillStyle = ink; c.fillText(spec.group, PAD + 26, y + 1);
          var tx = PAD + 26 + c.measureText(spec.group).width + 30;
          c.fillRect(tx, y - 1, 3, 24);
          c.fillText(spec.tickLabel, tx + 12, y + 1);
        }
        y += 40;
      }
      spec.rows.forEach(function (r) {
        c.font = (r.strong ? "700 " : "400 ") + "22px " + sans;
        var lines = wrapText(c, r.label, labelW);
        var rowH = Math.max(36, lines.length * 28) + 14;
        var by = y + (rowH - 14 - 30) / 2;
        if (draw) {
          c.fillStyle = ink;
          lines.forEach(function (l, i) { c.fillText(l, PAD, y + i * 28 + (rowH - 14 - lines.length * 28) / 2 + 2); });
          if (r.note) {
            c.font = "italic 400 19px " + sans; c.fillStyle = muted; c.fillText(r.note, barX, by + 5);
          } else if (r.segs) {
            var x0 = barX;
            r.segs.forEach(function (sg) {
              var w = barW * sg.v;
              if (sg.color === "dk") hatch(x0, by, w, 30); else { c.fillStyle = fill(sg.color); c.fillRect(x0, by, w, 30); }
              if (w >= 46) {
                c.font = "700 18px " + sans; c.textAlign = "center";
                c.fillStyle = sg.color === "dk" ? ink : inkOn(sg.color);
                c.fillText(pct(sg.v), x0 + w / 2, by + 6);
                c.textAlign = "left";
              }
              x0 += w;
              c.fillStyle = "#ffffff"; c.fillRect(x0 - 1, by, 2, 30);  /* surface gap between segments */
            });
            if (r.sideText) {
              hatch(W - PAD - sideW + 14, by + 6, 18, 18);
              c.font = "600 19px " + sans; c.fillStyle = ink; c.fillText(r.sideText, W - PAD - sideW + 40, by + 5);
            }
          } else {
            c.fillStyle = track0; c.fillRect(barX, by, barW, 30);
            c.fillStyle = fill(r.color); c.fillRect(barX, by, Math.max(2, barW * r.value / (spec.max || 1)), 30);
            if (r.tick != null) { c.fillStyle = ink; c.fillRect(barX + barW * r.tick / (spec.max || 1) - 1.5, by - 5, 3, 40); }
            c.font = "700 22px " + sans; c.textAlign = "right"; c.fillStyle = ink;
            c.fillText(r.text, W - PAD, by + 4);
            c.textAlign = "left";
          }
        }
        y += rowH;
      });
      y += 18;
      c.font = "400 17px " + sans;
      spec.notes.concat(url ? [url] : []).forEach(function (n) {
        wrapText(c, n, W - 2 * PAD).forEach(function (l) { if (draw) { c.fillStyle = muted; c.fillText(l, PAD, y); } y += 24; });
      });
      y += 16;
      if (draw) { c.fillStyle = navy; c.fillRect(PAD, y, W - 2 * PAD, 3); }
      y += 16;
      c.font = "700 19px " + sans;
      if (draw) { c.fillStyle = navy; c.fillText("Bipartisan Policy Center", PAD, y); }
      y += 28 + PAD - 16;
      return y;
    }
    var H = layout(false);
    cv.width = W; cv.height = H;
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, W, H);
    layout(true);
    cv.toBlob(function (blob) {
      if (!blob) return;
      if (typeof window.BPCP_ON_IMAGE === "function") { window.BPCP_ON_IMAGE(blob, spec.file + ".png"); return; }
      saveBlob(blob, spec.file + ".png");
    }, "image/png");
  }
  /* the address printed on the image: only a real page, never a preview or file URL */
  function chartUrlSafe(ctx) {
    var u = chartUrl(ctx);
    return /^https:\/\//.test(u) ? u.replace(/^https:\/\/(www\.)?/, "") : "";
  }

  /* ---------- public API ---------- */

  function mountAll(scope, data) {
    (scope || document).querySelectorAll("[data-bpcp]").forEach(function (el) {
      if (el.__bpcp || el.__bpcpScrolly) return;
      try {
        var cfg = JSON.parse(el.getAttribute("data-bpcp"));
        if (cfg.view === "scrolly") mountScrolly(el, cfg, data); else mount(el, cfg, data);
      }
      catch (err) { el.textContent = "Chart could not load: " + err.message; }
    });
  }

  function replayAll() {
    document.querySelectorAll(".bpcp").forEach(function (el) {
      var ctx = el.__bpcp;
      if (!ctx) return;
      if (ctx.view === hero) heroReset(ctx);
      play(ctx);
    });
  }

  /* ---------- WordPress boot ----------
   * <script src=".../poll-embed.js" data-src=".../poll_data.json" defer>
   * fetches the data once, then mounts every [data-bpcp] element on the page.
   * Without data-src (the workbench, which inlines its data) nothing auto-mounts.
   */
  function boot() {
    var src = SCRIPT ? SCRIPT.getAttribute("data-src") : null;
    if (!src) return;
    var els = document.querySelectorAll("[data-bpcp]");
    if (!els.length) return;
    fetch(src, { credentials: "omit" })
      .then(function (r) {
        if (!r.ok) throw new Error("data file returned " + r.status);
        return r.json();
      })
      .then(function (d) {
        window.BPCP_DATA = d;
        mountAll(document, d);
      })
      .catch(function (err) {
        els.forEach(function (el) {
          el.classList.add("bpcp", "is-error");
          var wait = el.querySelector(".bpcp-wait");
          if (wait) wait.textContent = "This chart could not load. Its figures are below.";
          else el.textContent = "This chart could not load. The figures are in the text of this page.";
        });
        if (window.console) console.error("BPCPoll:", err);
      });
  }

  // Closed <details> print empty, so open every numbers table for printing.
  window.addEventListener("beforeprint", function () {
    document.querySelectorAll(".bpcp details").forEach(function (d) { d.open = true; });
  });

  window.BPCPoll = { mount: mount, mountScrolly: mountScrolly, mountAll: mountAll, replayAll: replayAll, icons: ICONS, version: "0.7.2" };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
