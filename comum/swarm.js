(() => {
  "use strict";

  const canvas = document.querySelector("#swarm");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const root = document.documentElement;
  const header = document.querySelector(".header");
  const switcher = document.querySelector("#motion-switch");
  const switchLabel = document.querySelector("#motion-label");
  const panel = document.querySelector("#build-panel");
  const readout = document.querySelector("#build-count");
  const hint = document.querySelector("#build-hint");
  const tour = document.querySelector("#build-tour");
  const rate = document.querySelector("#build-rate");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const en = root.lang === "en";
  const T = en
    ? { idle: "Idle", draw: "Thinking", type: "Speaking", done: "Done", replay: "Replay effect", skip: "Skip animation", pause: "Pause tour", tour: "Tour", next: "Scroll to continue" }
    : { idle: "Parado", draw: "Pensando", type: "Falando", done: "Concluído", replay: "Reproduzir efeito", skip: "Pular animação", pause: "Pausar tour", tour: "Tour", next: "Role para continuar" };
  const compact = matchMedia("(max-width: 720px)");
  const model = root.dataset.model;
  const themes = {
    a: { bg: "#05161a", panel: "#072e33", ink: "#a7c9d9", accent: "#6da5c0", guide: "#6da5c0", dark: "#05161a",
      colors: ["#a7c9d9", "#6da5c0", "#0f969c", "#99c0d3"] },
    b: { bg: "#051f20", panel: "#0b2b26", ink: "#daf1de", accent: "#8eb69b", guide: "#8eb69b", dark: "#051f20",
      colors: ["#8eb69b", "#daf1de", "#8eb69b", "#daf1de"] },
    c: { bg: "#f1f7f7", panel: "#d5e5e5", ink: "#4a5656", accent: "#826b6a", guide: "#5d6b6b", dark: "#4a5656",
      colors: ["#4a5656", "#826b6a", "#5d6b6b", "#4f5b5b"] }
  };
  const theme = themes[model];
  const colors = theme.colors;
  const room = model === "b" ? [...document.querySelectorAll(".room-status, .case-state")].map(badge => ({
    badge,
    group: badge.dataset.watch ? document.getElementById(badge.dataset.watch) : badge.closest(".project")
  })) : [];

  function updateRoom(active, work) {
    const labels = { idle: T.idle, draw: T.draw, type: T.type, done: T.done };
    for (const { badge, group } of room) {
      const sections = group.matches("[data-scene]") ? [group] : [...group.querySelectorAll("[data-scene]")];
      const state = active && group.contains(active.el) ? work : sections.every(el => el.hasAttribute("data-built")) ? "done" : "idle";
      if (badge.dataset.state === state) continue;
      badge.dataset.state = state;
      badge.textContent = labels[state];
    }
  }
  const scenes = [...document.querySelectorAll("[data-scene]")].map(el => {
    const jobs = [...el.querySelectorAll("[data-box],[data-type]")].map((node, index) => {
      const type = node.hasAttribute("data-type") ? "text" : "box";
      return { node, type, index, text: type === "text" ? Array.from(node.textContent) : null, shown: -1 };
    });
    return { el, jobs: [{ node: el, type: "shell", index: -1 }, ...jobs], time: 0 };
  });
  const heroScene = scenes[0];
  const shortHero = root.hasAttribute("data-product");
  const openingLength = shortHero ? 780 : 1370;
  const finishLength = shortHero ? 850 : 1750;
  const total = scenes.reduce((sum, scene) => sum + scene.jobs.length, 0);
  const pointer = { x: -1000, y: -1000 };
  let agents = [], raf, width, height, scale, built, age, previous, speed, lastScroll, velocity;
  let playing = false, touring = false, tourY = 0, furthestScroll = 0;
  let maxAgentsTracked = compact.matches ? 6 : 18;
  let rebuildSeconds = null;
  let phase = "open", phaseAt = 0, visitScene = null, polishKind = "fold";
  let polishPlan = [];
  const POLISH_MS = finishLength;
  const SECTION_POLISH_MS = 1400;
  const CONVERGE_MS = 640;
  const EXIT_MS = 1200;
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = t => t * t * (3 - 2 * t);
  const fastOut = t => 1 - (1 - clamp(t)) ** 2;
  const quad = (a, b, c, t) => { const u = 1 - t; return u * u * a + 2 * u * t * b + t * t * c; };
  const between = (a, b, c, t) => mix(mix(a, b, t), mix(b, c, t), t);

  function fit() {
    width = innerWidth;
    height = innerHeight;
    scale = compact.matches ? 1 : Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function resetJob(job) {
    job.done = false;
    job.shown = -1;
    delete job.localStart;
    job.node.removeAttribute("data-ready");
    job.node.classList.remove("drawing-title");
    if (job.typed) {
      job.node.textContent = job.text.join("");
      job.node.removeAttribute("aria-label");
      job.typed = null;
    }
    if (job.reveal) {
      job.reveal.cancel();
      job.reveal = null;
    }
  }

  function stop() {
    playing = false;
    touring = false;
    phase = "rest";
    visitScene = null;
    clearFx();
    cancelAnimationFrame(raf);
    root.classList.remove("building");
    canvas.hidden = true;
    panel.hidden = true;
    switcher.hidden = reduced.matches;
    switchLabel.textContent = T.replay;
    for (const scene of scenes) {
      scene.el.dataset.built = "";
      scene.jobs.forEach(resetJob);
    }
    updateRoom();
  }

  function start() {
    stop();
    if (reduced.matches) return;
    agents = [];
    built = age = velocity = 0;
    maxAgentsTracked = shortHero ? 5 : compact.matches ? 6 : 18;
    rebuildSeconds = null;
    speed = Number(rate.value);
    previous = null;
    phase = "open";
    phaseAt = 0;
    visitScene = null;
    polishPlan = [];
    clearFx();
    delete root.dataset.swarmError;
    lastScroll = scrollY;
    furthestScroll = scrollY;
    for (const scene of scenes) {
      scene.time = 0;
      delete scene.el.dataset.built;
    }
    playing = true;
    updateRoom();
    root.classList.add("building");
    switchLabel.textContent = T.skip;
    readout.textContent = maxAgentsTracked + " agents · 0 / " + total + " layers";
    hint.textContent = "";
    updateTour(false);
    canvas.hidden = panel.hidden = false;
    fit();
    raf = requestAnimationFrame(frame);
  }

  function updateTour(value) {
    touring = value;
    tourY = scrollY;
    tour.setAttribute("aria-pressed", String(touring));
    tour.textContent = touring ? T.pause : T.tour;
  }

  function timeline(scene, job) {
    if (job.type === "text" && !job.keys) {
      let elapsed = 0;
      job.keys = job.text.map((ch, idx) => {
        elapsed += (compact.matches ? 10 : 15) + (idx * 7 % 9) + (/\s|[.,]/.test(ch) ? 16 : 0);
        return elapsed;
      });
    }

    if (job.type === "shell") return [0, compact.matches ? 350 : 500];

    if (scene.el.dataset.scene === "hero" && !shortHero) {
      const textLen = (index, lead) => {
        const item = scene.jobs.find(entry => entry.index === index);
        return lead + (item?.keys?.at(-1) || 0);
      };
      const eyebrow = textLen(0, 280);
      const titleA = textLen(1, 280);
      const titleB = textLen(2, 280);
      const copy = textLen(3, 340);
      const s0 = 160;
      const s1 = s0 + eyebrow + 50;
      const s2 = s1 + titleA + 50;
      const s3 = s2 + titleB + 70;
      const afterCopy = s3 + copy + 80;
      if (job.index === 0) return [s0, eyebrow];
      if (job.index === 1) return [s1, titleA];
      if (job.index === 2) return [s2, titleB];
      if (job.index === 3) return [s3, copy];
      if (job.index === 4) return [afterCopy, 650];
      if (job.index === 5) return [afterCopy + 140, 1050];
    }

    if (job.type === "box") return [0, compact.matches ? 380 : 480];
    return [0, 300 + (job.keys?.at(-1) || 0)];
  }

  function textPoint(job, count, target) {
    if (!job.typed) return [target.left + 4, target.top + 9];
    if (!job.caret || job.shown !== count) {
      job.shown = count;
      job.typed.prefix.data = job.text.slice(0, Math.max(0, count)).join("");
      job.typed.remaining.textContent = job.text.slice(Math.max(0, count)).join("");
      const range = document.createRange();
      const last = job.typed.prefix.length;
      if (last) {
        const characterLength = job.text[Math.max(0, count) - 1]?.length || 1;
        range.setStart(job.typed.prefix, Math.max(0, last - characterLength));
        range.setEnd(job.typed.prefix, last);
      } else {
        range.selectNodeContents(job.typed.remaining);
      }
      const rect = range.getClientRects()[(last ? range.getClientRects().length - 1 : 0)];
      job.caret = rect ? [last ? rect.right : rect.left, rect.top + Math.min(rect.height / 2, 44)] : [target.left, target.top];
      job.caretScroll = scrollY;
    }
    if (!job.caret) return [target.left + 4, target.top + 9];
    return [job.caret[0], job.caret[1] + (job.caretScroll ?? scrollY) - scrollY];
  }

  function typeJob(job, elapsed, target) {
    if (!job.typed) {
      const prefix = document.createTextNode("");
      const remaining = document.createElement("span");
      remaining.className = "untyped";
      remaining.setAttribute("aria-hidden", "true");
      job.node.setAttribute("aria-label", job.text.join(""));
      job.node.replaceChildren(prefix, remaining);
      job.node.dataset.ready = "";
      job.typed = { prefix, remaining };
      if (job.node.matches("h1 > span, h2")) {
        if (model === "a") job.node.classList.add("drawing-title");
        const fontSize = parseFloat(getComputedStyle(job.node).fontSize);
        const startScale = 18 / fontSize;
        job.reveal = job.node.animate([
          { transform: "scale(" + startScale + ")", opacity: .3 },
          { transform: "scale(1)", opacity: 1 }
        ], { duration: compact.matches ? 430 : 740, easing: "ease-out" });
      }
    }
    let letters = job.shown < 0 ? 0 : job.shown;
    while (letters < job.text.length && job.keys[letters] <= elapsed) letters++;
    return textPoint(job, letters, target);
  }

  function finishJob(job) {
    job.node.classList.remove("drawing-title");
    if (job.type === "box") {
      job.reveal = job.node.animate([
        { opacity: .2, transform: "translateY(9px)" },
        { opacity: 1, transform: "translateY(0)" }
      ], { duration: compact.matches ? 170 : 330, easing: "ease-out" });
    }
    job.node.dataset.ready = "";
    if (job.typed) {
      job.node.textContent = job.text.join("");
      job.node.removeAttribute("aria-label");
      job.typed = null;
    }
    job.done = true;
    built++;
  }

  function seen(scene) {
    const rect = scene.el.getBoundingClientRect();
    return rect.bottom > 80 && rect.top < height - 70;
  }

  function queuedScene() {
    const next = scenes.find(scene => !scene.el.hasAttribute("data-built"));
    if (next && next.el.getBoundingClientRect().top + scrollY <= furthestScroll + height * 1.35) {
      return next;
    }
    return null;
  }

  function gather(scene, dt) {
    const tasks = [];
    const isHero = scene === heroScene;
    const aboveView = scene.el.getBoundingClientRect().bottom <= header.offsetHeight;
    const following = scenes[scenes.indexOf(scene) + 1];
    const catchingUp = !isHero && furthestScroll > 0 && following
      && following.el.getBoundingClientRect().top + scrollY <= furthestScroll + height;
    // Seções já percorridas continuam na fila, com ritmo maior fora da tela.
    scene.time += dt * (shortHero ? 2 : aboveView ? 3 : catchingUp ? 2 : 1);
    for (const job of scene.jobs) {
      if (job.done) continue;
      if ((!isHero || shortHero) && job.index > 0 && !scene.jobs[job.index].done) continue;
      const [startAt, duration] = timeline(scene, job);
      if (scene.time < startAt) continue;
      const elapsed = isHero && !shortHero ? scene.time - startAt : scene.time - (job.localStart ??= scene.time);
      if (elapsed >= duration) {
        finishJob(job);
        continue;
      }
      const jobRect = job.node.getBoundingClientRect();
      if (jobRect.bottom < 20 || jobRect.top > height + 20) continue;
      const progress = ease(clamp((elapsed - 150) / (duration - 150)));
      if (job.type === "text") {
        const cursor = elapsed > 280 ? typeJob(job, elapsed - 280, jobRect) : [jobRect.left, jobRect.top + 5];
        tasks.push({ job, rect: jobRect, cursor, tool: elapsed > 240 ? "type" : "arrow", progress: 1 });
      } else {
        const cursor = [mix(jobRect.left, jobRect.right, progress), mix(jobRect.top, jobRect.bottom, progress)];
        tasks.push({ job, rect: jobRect, cursor, tool: elapsed > 100 ? "cross" : "arrow", progress });
      }
    }
    if (scene.jobs.every(job => job.done)) scene.el.dataset.built = "";
    return tasks;
  }

  function ruler() {
    const y = scrollY;
    ctx.fillStyle = theme.panel;
    ctx.fillRect(0, 0, width, 19);
    ctx.fillRect(0, 0, 22, height);
    ctx.fillStyle = theme.ink;
    ctx.font = "9px ui-monospace, monospace";
    const step = compact.matches ? 20 : 16;
    for (let x = step * 2; x < width; x += step) {
      const major = x % (step * 5) === 0;
      ctx.fillRect(x, major ? 11 : 15, 1, major ? 8 : 4);
      if (major) ctx.fillText(String(x), x + 3, 9);
    }
    for (let mark = Math.ceil((y + 19) / step) * step; mark < y + height; mark += step) {
      const top = Math.round(mark - y);
      const major = mark % (step * 5) === 0;
      ctx.fillRect(major ? 15 : 18, top, major ? 7 : 4, 1);
      if (major) ctx.fillText(String(mark), 1, top - 3, 19);
    }
  }

  function outline(task, detailed) {
    const { rect, tool, progress } = task;
    if (tool === "arrow") return;
    const x = rect.left, y = rect.top;
    const w = Math.max(1, rect.width * progress), h = Math.max(1, rect.height * progress);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1;
    if (tool === "cross") {
      ctx.fillStyle = theme.accent + "1c";
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeRect(x, y, w, h);
    if (detailed) {
      ctx.fillStyle = theme.ink;
      for (const corner of [[x,y],[x+w,y],[x,y+h],[x+w,y+h]]) ctx.fillRect(corner[0]-2,corner[1]-2,4,4);
    }
    if (tool === "cross" && detailed) {
      const label = Math.round(w) + " × " + Math.round(h);
      ctx.font = "10px ui-monospace, monospace";
      const badge = ctx.measureText(label).width + 10;
      const left = clamp(x + w / 2 - badge / 2, 24, width - badge - 8);
      const top = clamp(y + h + 6, 22, height - 23);
      ctx.fillStyle = theme.panel;
      ctx.fillRect(left, top, badge, 16);
      ctx.fillStyle = theme.ink;
      ctx.fillText(label, left + 5, top + 11);
    }
  }

  function guides(tasks) {
    const anchors = tasks.filter(task => task.tool !== "arrow").slice(0, compact.matches ? 2 : 4);
    const heroEl = document.querySelector(".hero");
    const first = heroEl ? heroEl.offsetLeft : 40;
    ctx.lineWidth = 1;
    if (!anchors.length) {
      const bottom = clamp((age - 1200) * 2, 19, height);
      ctx.strokeStyle = theme.guide + "88";
      ctx.beginPath();
      ctx.moveTo(first, 19);
      ctx.lineTo(first, bottom);
      ctx.stroke();
    }
    anchors.forEach(({ rect, progress }, index) => {
      ctx.strokeStyle = index % 2 ? theme.accent + "a0" : theme.guide + "9c";
      ctx.setLineDash(index % 2 ? [3, 5] : []);
      ctx.beginPath();
      ctx.moveTo(rect.left, 19);
      ctx.lineTo(rect.left, mix(19, Math.max(rect.top, 20), Math.max(.25, progress)));
      ctx.moveTo(22, rect.top);
      ctx.lineTo(mix(22, Math.max(rect.left, 22), Math.max(.25, progress)), rect.top);
      ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  function orbit(i) {
    const t = clamp(age / 1350);
    const angle = i * 2.399 + t * (5 + i % 4 * .44);
    const size = Math.min(height, width) * (.055 + (i % 8) * .014);
    const radius = size * (.68 + t * .73) * Math.min(1, age / 240);
    return [width / 2 + Math.cos(angle) * radius, height / 2 + Math.sin(angle) * radius * .72];
  }

  function drawCursor(agent, tool = "arrow", alpha = 1) {
    ctx.save();
    const trail = agent.trail ??= [];
    const last = trail.at(-1);
    if (!last || Math.hypot(agent.x - last[0], agent.y - last[1]) > 7) {
      trail.push([agent.x, agent.y]);
      if (trail.length > (compact.matches ? 3 : 6)) trail.shift();
    }
    trail.forEach(([x, y], index) => {
      ctx.globalAlpha = alpha * ((index + 1) / trail.length) * .27;
      ctx.strokeStyle = agent.color;
      ctx.fillStyle = agent.color;
      ctx.lineWidth = 1.2;
      if (model === "a") {
        ctx.beginPath();
        ctx.moveTo(x - 3, y + 3); ctx.lineTo(x + 3, y - 3); ctx.stroke();
      } else if (model === "b") {
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      } else {
        ctx.beginPath(); ctx.ellipse(x, y, 3, 1.5, -.4, 0, 2 * Math.PI); ctx.fill();
      }
    });
    ctx.translate(agent.x, agent.y);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.15;
    ctx.lineJoin = "round";
    ctx.fillStyle = agent.color;
    ctx.strokeStyle = theme.dark;
    ctx.beginPath();
    if (tool === "arrow") {
      ctx.moveTo(0, 0);
      if (model === "a") {
        ctx.lineTo(0, 17); ctx.lineTo(5, 12); ctx.lineTo(9, 17); ctx.lineTo(11, 15); ctx.lineTo(7, 10); ctx.lineTo(15, 9);
      } else if (model === "b") {
        ctx.lineTo(4, 15); ctx.lineTo(8, 10); ctx.lineTo(15, 10); ctx.lineTo(8, 3);
      } else {
        ctx.quadraticCurveTo(3, 16, 8, 15); ctx.quadraticCurveTo(8, 9, 15, 8); ctx.quadraticCurveTo(12, 3, 0, 0);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      if (tool === "type") {
        ctx.moveTo(-4, -7); ctx.lineTo(4, -7);
        ctx.moveTo(0, -7); ctx.lineTo(0, 7);
        ctx.moveTo(-4, 7); ctx.lineTo(4, 7);
      } else {
        ctx.moveTo(-8, 0); ctx.lineTo(8, 0);
        ctx.moveTo(0, -8); ctx.lineTo(0, 8);
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.dark;
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = agent.color;
      ctx.stroke();
    }
    ctx.restore();
  }

  function ensureAgents(count) {
    while (agents.length < count) {
      const i = agents.length;
      const [x, y] = age <= 1400 ? orbit(i) : [width * (.16 + (i % 7) * .11), 28 + (i % 5) * 24];
      agents.push({ x, y, vx: Math.cos(i) * 1.8, vy: Math.sin(i) * 1.8, color: colors[i % colors.length], key: null, flight: 0 });
    }
  }

  function moveAgents(tasks, count, dt) {
    const available = new Set(tasks);
    const active = agents.slice(0, count);
    const pendingRect = visitScene && !tasks.length ? visitScene.el.getBoundingClientRect() : null;

    // 1. Cada tarefa de texto tem exatamente UM cursor dono
    const assignments = active.map(agent => {
      const current = tasks.find(task => task.job === agent.key);
      if (available.delete(current)) return current;
      return null;
    });

    const activeTextTasks = tasks.filter(t => t.tool === "type" || t.job.type === "text");

    active.forEach((agent, i) => {
      let task = assignments[i];
      if (!task && available.size > 0) {
        task = available.values().next().value;
        available.delete(task);
      }

      const key = task ? task.job : `idle-${i}`;
      let tx, ty, tool;

      if (task) {
        [tx, ty] = task.cursor;
        tool = task.tool;
      } else if (pendingRect && (pendingRect.bottom <= 0 || pendingRect.top >= height)) {
        tool = "arrow";
        tx = width * (0.38 + i * 0.12);
        ty = pendingRect.bottom <= 0 ? 116 + i * 18 : height - 92 - i * 18;
      } else {
        // 2. Os cursores sem tarefa vão para pontos DIFERENTES da dobra (réguas, guias, diagramas)
        tool = "arrow";
        const slot = i % 7;
        const phase = (age / 950) + i * 1.37;
        if (slot === 0) {
          // Régua superior
          tx = 45 + ((i * 123 + age * 0.09) % (width - 90));
          ty = 23 + (i % 3) * 5;
        } else if (slot === 1) {
          // Régua lateral
          tx = 25 + (i % 3) * 5;
          ty = 45 + ((i * 137 + age * 0.09) % (height - 90));
        } else if (slot === 2 || slot === 3) {
          // Área visual/diagrama/cards à direita
          const cx = width * 0.72;
          const cy = height * 0.44;
          tx = cx + Math.cos(phase) * (width * 0.16) + (i % 4) * 22;
          ty = cy + Math.sin(phase * 0.8) * (height * 0.18) + (i % 3) * 20;
        } else if (slot === 4) {
          // Ações inferiores/margem esquerda
          const cx = width * 0.36;
          const cy = height * 0.72;
          tx = cx + Math.sin(phase * 0.8) * (width * 0.20) + (i % 4) * 25;
          ty = cy + Math.cos(phase * 0.7) * (height * 0.12) + (i % 3) * 16;
        } else {
          // Perímetro externo de layout
          const angle = (i / count) * Math.PI * 2 + (age / 1800);
          tx = width / 2 + Math.cos(angle) * (width * 0.38);
          ty = height / 2 + Math.sin(angle) * (height * 0.36);
        }

        // Bloqueio de proximidade: afasta cursores ociosos de QUALQUER texto ativo (mínimo 190px)
        for (const textTask of activeTextTasks) {
          const cx = textTask.rect.left + textTask.rect.width / 2;
          const cy = textTask.rect.top + textTask.rect.height / 2;
          const dist = Math.hypot(tx - cx, ty - cy);
          if (dist < 190) {
            const angle = Math.atan2(ty - cy || 1, tx - cx || 1);
            tx = (textTask.rect.left + textTask.rect.width / 2) + Math.cos(angle) * 220;
            ty = (textTask.rect.top + textTask.rect.height / 2) + Math.sin(angle) * 220;
          }
        }
      }

      tx = clamp(tx, 24, width - 21);
      ty = clamp(ty, 26, height - 20);

      if (agent.key !== key) {
        agent.key = key;
        agent.fromX = agent.x;
        agent.fromY = agent.y;
        agent.flight = 0;
      }
      agent.flight += dt;
      const curve = ease(clamp(agent.flight / (task ? 315 + (i % 5) * 17 : 590)));
      const bend = (i % 2 ? 1 : -1) * (26 + (i % 6) * 9);
      agent.x = between(agent.fromX, (agent.fromX + tx) / 2 + bend, tx, curve);
      agent.y = between(agent.fromY, (agent.fromY + ty) / 2 - bend, ty, curve);
      drawCursor(agent, curve > 0.71 && task ? tool : "arrow", task ? 1 : 0.65);
    });
  }

  function clearFx() {
    document.querySelectorAll(".swarm-selected, .swarm-click, .swarm-hover").forEach(el => {
      el.classList.remove("swarm-selected", "swarm-click", "swarm-hover");
    });
  }

  function rebuiltLine() {
    return "✓ Rebuilt by " + maxAgentsTracked + " agents in " + rebuildSeconds + "s";
  }

  function place(el, ax, ay) {
    const rect = el.getBoundingClientRect();
    return { el, ax, ay, x: rect.left + rect.width * ax, y: rect.top + rect.height * ay };
  }

  function spreadPoints(scope, taken, need) {
    const rect = scope.getBoundingClientRect();
    const points = [];
    const cols = Math.max(3, Math.ceil(Math.sqrt(need + taken.length)));
    const rows = Math.max(2, Math.ceil((need + taken.length) / cols));
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = rect.left + ((col + 0.5) / cols) * Math.max(rect.width, 80);
        const y = rect.top + ((row + 0.5) / rows) * Math.max(rect.height, 80);
        if (taken.every(point => Math.hypot(point.x - x, point.y - y) > 76)) points.push({ x, y });
      }
    }
    let n = 0;
    while (points.length < need) {
      const angle = n * 2.399;
      const radius = 90 + (n % 6) * 34;
      points.push({
        x: width / 2 + Math.cos(angle) * radius,
        y: height * 0.42 + Math.sin(angle) * radius * 0.62
      });
      n++;
    }
    return points;
  }

  function beginPolish(kind) {
    clearFx();
    phase = "polish";
    polishKind = kind;
    phaseAt = age;
    canvas.hidden = false;
    const fold = kind === "fold";
    const scope = fold ? document.querySelector(".hero") : (visitScene?.el || document.querySelector("main"));
    const text = scope.querySelector("[data-type]") || document.querySelector(".hero-copy > p");
    const box = scope.querySelector("[data-box]") || scope;
    const button = fold ? document.querySelector(".primary") : (scope.querySelector("a, h2, h3") || text);
    const card = fold ? document.querySelector(".hero-diagram") : (scope.closest("article") || scope.querySelector("article") || scope);
    const roles = [];
    if (text) roles.push({ role: "select", ...place(text, 0.08, 0.45) });
    if (button) roles.push({ role: "click", ...place(button, 0.55, 0.55) });
    if (card) roles.push({ role: "hover", ...place(card, 0.72, 0.58) });
    if (box) roles.push({ role: "align", ...place(box, 0.04, 0.08) });
    if (fold) roles.push({ role: "ruler", el: null, ax: 0, ay: 0, x: 48, y: 24 });
    const count = fold ? Math.max(1, maxAgentsTracked) : Math.min(agents.length || (compact.matches ? 2 : 3), compact.matches ? 2 : 3);
    ensureAgents(count);
    const extras = spreadPoints(scope, roles, Math.max(0, count - roles.length));
    polishPlan = agents.slice(0, count).map((agent, index) => {
      const named = roles[index];
      const spot = named || extras[index - roles.length] || extras[0];
      agent.flightKey = null;
      return { role: named ? named.role : "tap", el: named?.el || null, ax: spot.ax ?? 0.5, ay: spot.ay ?? 0.5, x: spot.x, y: spot.y };
    });
  }

  function beginConverge() {
    clearFx();
    phase = "converge";
    phaseAt = age;
    if (!rebuildSeconds) rebuildSeconds = Math.max(1, Math.round((age - 1370) / 1000));
    if (built >= total) rebuildSeconds = Math.max(rebuildSeconds, Math.round((age - 1370) / 1000));
    polishPlan.forEach((item, index) => {
      const angle = index * 2.399;
      item.el = null;
      item.role = "meet";
      item.x = width / 2 + Math.cos(angle) * 18;
      item.y = height - 118 + Math.sin(angle) * 12;
    });
    agents.forEach(agent => { agent.flightKey = null; });
    readout.textContent = rebuiltLine();
    hint.textContent = "";
  }

  function beginExit() {
    phase = "exit";
    phaseAt = age;
    const count = polishPlan.length || agents.length;
    agents.slice(0, count).forEach((agent, index) => {
      const angle = -Math.PI / 2 + ((index + 0.5) / count) * Math.PI * 2;
      const distance = Math.hypot(width, height) * 0.72;
      agent.exitX = width / 2 + Math.cos(angle) * distance;
      agent.exitY = height - 118 + Math.sin(angle) * distance;
      agent.bendX = width / 2 + Math.cos(angle + 0.7) * distance * 0.42;
      agent.bendY = height * 0.58 + Math.sin(angle - 0.5) * distance * 0.36;
      agent.flightKey = null;
    });
  }

  function enterRest() {
    clearFx();
    phase = "rest";
    phaseAt = age;
    visitScene = null;
    polishPlan = [];
    canvas.hidden = true;
    ctx.clearRect(0, 0, width, height);
    agents = [];
    if (rebuildSeconds) readout.textContent = rebuiltLine();
    if (built < total) {
      hint.textContent = T.next;
      previous = null;
    } else {
      hint.textContent = "";
      playing = false;
      touring = false;
      root.classList.remove("building");
      switchLabel.textContent = T.replay;
      tour.setAttribute("aria-pressed", "false");
      tour.textContent = T.tour;
    }
    root.dataset.swarm = "rest";
    root.dataset.swarmCount = "0";
  }

  function beginVisit(scene) {
    clearFx();
    polishPlan = [];
    visitScene = scene;
    phase = "visit";
    phaseAt = age;
    canvas.hidden = false;
    const count = compact.matches ? 2 : 3;
    hint.textContent = "";
    if (agents.length) {
      agents.length = count;
      agents.forEach(agent => { agent.key = null; agent.flightKey = null; });
      return;
    }
    agents = Array.from({ length: count }, (_, index) => {
      const side = index % 4;
      return {
        x: side === 0 ? -48 : side === 1 ? width + 48 : width * (0.25 + index * 0.22),
        y: side === 2 ? -48 : side === 3 ? height + 48 : height * (0.32 + index * 0.18),
        vx: 0, vy: 0, color: colors[(index * 3) % colors.length], key: null, flight: 0
      };
    });
  }

  function flyToward(agent, tx, ty, dur, bend, dt, key) {
    if (agent.flightKey !== key) {
      agent.flightKey = key;
      agent.fromX = agent.x;
      agent.fromY = agent.y;
      agent.flight = 0;
    }
    agent.flight += dt;
    if (agent.flight >= dur) {
      agent.x = tx;
      agent.y = ty;
      return 1;
    }
    const curve = ease(agent.flight / dur);
    agent.x = between(agent.fromX, (agent.fromX + tx) / 2 + bend, tx, curve);
    agent.y = between(agent.fromY, (agent.fromY + ty) / 2 - bend, ty, curve);
    return curve;
  }

  function drawExit() {
    const t = clamp((age - phaseAt) / EXIT_MS);
    const curve = ease(t);
    const alpha = t < 0.22 ? 1 : 1 - ease((t - 0.22) / 0.78);
    agents.slice(0, polishPlan.length).forEach(agent => {
      if (agent.flightKey !== "exit") {
        agent.flightKey = "exit";
        agent.fromX = agent.x;
        agent.fromY = agent.y;
      }
      agent.x = quad(agent.fromX, agent.bendX, agent.exitX, curve);
      agent.y = quad(agent.fromY, agent.bendY, agent.exitY, curve);
      if (alpha > 0.02) drawCursor(agent, "arrow", alpha);
    });
  }

  function trackPolish(t) {
    polishPlan.forEach(item => {
      if (item.role === "ruler") {
        const pull = ease(clamp((t - 0.12) / 0.5));
        item.x = mix(36, width - 52, pull);
        item.y = 24;
        return;
      }
      if (!item.el?.isConnected) return;
      const rect = item.el.getBoundingClientRect();
      if (item.role === "select") {
        const along = ease(clamp((t - 0.3) / 0.4));
        item.x = mix(rect.left + 8, Math.max(rect.left + 16, rect.right - 12), along);
        item.y = rect.top + Math.min(22, rect.height * 0.55);
      } else if (item.role === "align") {
        const along = ease(clamp((t - 0.18) / 0.5));
        item.x = mix(rect.left, rect.right, along);
        item.y = rect.top + 2;
      } else {
        item.x = rect.left + rect.width * item.ax;
        item.y = rect.top + rect.height * item.ay;
      }
      item.x = clamp(item.x, 20, width - 18);
      item.y = clamp(item.y, 22, height - 18);
    });
    polishPlan.forEach(item => {
      if (!item.el) return;
      if (item.role === "select") item.el.classList.toggle("swarm-selected", t > 0.2 && t < 0.8);
      if (item.role === "click") item.el.classList.toggle("swarm-click", t > 0.42 && t < 0.96);
      if (item.role === "hover") item.el.classList.toggle("swarm-hover", t > 0.24 && t < 0.9);
    });
    const fx = [];
    if (document.querySelector(".swarm-selected")) fx.push("select");
    if (document.querySelector(".swarm-click")) fx.push("click");
    if (document.querySelector(".swarm-hover")) fx.push("hover");
    if (polishPlan.some(item => item.role === "align")) fx.push("align");
    if (polishPlan.some(item => item.role === "ruler")) fx.push("ruler");
    if (fx.length) root.dataset.polishFx = fx.join(",");
  }

  function drawPolishMarks(t) {
    const select = polishPlan.find(item => item.role === "select" && item.el);
    if (select && t > 0.2 && t < 0.8) {
      const rect = select.el.getBoundingClientRect();
      const grow = ease(clamp((t - 0.2) / 0.45));
      ctx.fillStyle = theme.accent + "48";
      ctx.fillRect(rect.left, rect.top + 2, Math.max(10, rect.width * grow), Math.max(8, rect.height - 4));
    }
    const align = polishPlan.find(item => item.role === "align" && item.el);
    if (align && t > .25 && t < .89) {
      const rect = align.el.getBoundingClientRect();
      const x = clamp(rect.left + 8, 26, width - 94);
      const y = clamp(rect.top - 17, 27, height - 20);
      const progress = ease(clamp((t - .25) / .33));
      ctx.save();
      ctx.globalAlpha = progress * (1 - ease(clamp((t - .72) / .17)));
      ctx.strokeStyle = theme.accent;
      ctx.fillStyle = theme.accent;
      ctx.lineWidth = 1.5;
      if (model === "a") {
        ctx.beginPath();
        ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5);
        ctx.moveTo(x, y); ctx.lineTo(x + 55 * progress, y);
        ctx.moveTo(x + 55 * progress, y - 5); ctx.lineTo(x + 55 * progress, y + 5);
        ctx.stroke();
        ctx.font = "10px monospace";
        ctx.fillText(Math.round(rect.width) + " px", x + 62, y + 3);
      } else if (model === "b") {
        for (let index = 0; index < 6; index++) {
          ctx.globalAlpha *= index < Math.ceil(progress * 6) ? 1 : .7;
          ctx.fillRect(x + index * 7, y - 3, 4, 6);
        }
      } else {
        ctx.translate(x + 14, y);
        ctx.scale(.7 + progress * .3, .7 + progress * .3);
        ctx.beginPath();
        ctx.arc(0, 0, 9, 0, 2 * Math.PI); ctx.moveTo(-15, 0); ctx.lineTo(15, 0);
        ctx.moveTo(0, -15); ctx.lineTo(0, 15); ctx.stroke();
      }
      ctx.restore();
    }
    const click = polishPlan.find(item => item.role === "click" && item.el);
    if (click && t > 0.42 && t < 0.95) {
      const rect = click.el.getBoundingClientRect();
      const p = clamp((t - 0.42) / 0.45);
      ctx.beginPath();
      ctx.arc(rect.left + rect.width / 2, rect.top + rect.height / 2, 6 + p * 64, 0, Math.PI * 2);
      ctx.strokeStyle = theme.ink + Math.round((1 - p) * 255).toString(16).padStart(2, "0");
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  function drawPolishGuides(t) {
    const stow = clamp((t - 0.62) / 0.38);
    const align = polishPlan.find(item => item.role === "align" && item.el);
    if (align?.el) {
      const rect = align.el.getBoundingClientRect();
      const blink = 0.35 + Math.abs(Math.sin(age / 90)) * 0.65;
      ctx.save();
      ctx.globalAlpha = blink * (1 - stow);
      ctx.strokeStyle = theme.guide + "cc";
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(rect.left, 19);
      ctx.lineTo(rect.left, rect.top);
      ctx.moveTo(22, rect.top);
      ctx.lineTo(rect.left, rect.top);
      ctx.stroke();
      ctx.restore();
    }
    if (!polishPlan.some(item => item.role === "ruler")) return;
    const pull = ease(clamp((t - 0.1) / 0.5));
    const reach = mix(48, width - 16, pull);
    ctx.save();
    ctx.translate(0, -28 * ease(stow));
    ctx.globalAlpha = 1 - stow;
    ctx.fillStyle = theme.panel;
    ctx.fillRect(0, 0, reach, 19);
    ctx.fillRect(0, 0, 22, 19 + (1 - stow) * 70);
    ctx.fillStyle = theme.ink;
    ctx.font = "9px ui-monospace, monospace";
    for (let x = 32; x < reach; x += 16) {
      const major = x % 80 === 0;
      ctx.fillRect(x, major ? 11 : 15, 1, major ? 8 : 4);
      if (major) ctx.fillText(String(x), x + 3, 9);
    }
    ctx.restore();
  }

  function drawCrew(dt, toolFor) {
    const count = polishPlan.length;
    agents.slice(0, count).forEach((agent, index) => {
      const item = polishPlan[index];
      const bend = (index % 2 ? 1 : -1) * (18 + (index % 5) * 7);
      const curve = flyToward(agent, item.x, item.y, phase === "converge" ? 420 : 520, bend, dt, phase + ":" + index);
      const tool = toolFor(item, curve);
      drawCursor(agent, tool, 1);
    });
  }

  function drawOpening(count) {
    const fade = Math.min(1, age / 220, (openingLength - age) / 230);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = fade;
    ctx.fillStyle = theme.panel;
    ctx.strokeStyle = theme.guide;
    ctx.beginPath();
    ctx.roundRect(width / 2 - 25, height / 2 - 25, 50, 50, model === "c" ? 25 : 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 21px ui-monospace, monospace";
    ctx.fillText("M.", width / 2, height / 2);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "start";
    ctx.globalAlpha = 1;
    agents.slice(0, count).forEach((agent, index) => {
      [agent.x, agent.y] = orbit(index);
      drawCursor(agent, "arrow", Math.min(1, age / 170));
    });
  }

  function frame(now) {
    const dt = previous === null ? 16 : clamp(now - previous, 0, 1500);
    previous = now;
    const step = Math.min(dt, 120) * speed;
    age += step;
    if (touring && phase !== "open" && phase !== "build") {
      tourY += dt * 0.45;
      window.scrollTo(0, tourY);
      if (tourY >= root.scrollHeight - height - 2) updateTour(false);
    }
    const y = scrollY;
    furthestScroll = Math.max(furthestScroll, y);
    velocity = Math.max(velocity * 0.968, Math.abs(y - lastScroll) / Math.max(dt, 1));
    lastScroll = y;
    if (!canvas.hidden) ctx.clearRect(0, 0, width, height);
    root.dataset.swarm = phase;
    root.dataset.swarmCount = String(phase === "visit" ? agents.length : (polishPlan.length || agents.length));

    if (phase === "open") {
      const count = shortHero ? 5 : compact.matches ? 6 : 18;
      maxAgentsTracked = Math.max(maxAgentsTracked, count);
      ensureAgents(count);
      if (age < openingLength) {
        drawOpening(count);
        raf = requestAnimationFrame(frame);
        return;
      }
      phase = "build";
    }

    if (phase === "rest") {
      const next = queuedScene();
      if (next) beginVisit(next);
    } else if (phase === "polish" || phase === "converge" || phase === "exit") {
      const next = queuedScene();
      if (next && (polishKind === "section" || !seen(heroScene))) beginVisit(next);
    }

    if (phase === "build" || phase === "visit") {
      const scene = phase === "build" ? heroScene : visitScene;
      const tasks = gather(scene, step);
      if (scene.el.hasAttribute("data-built")) {
        updateRoom();
        const fold = phase === "build";
        const next = queuedScene();
        if (next && (!fold || !seen(heroScene))) beginVisit(next);
        else beginPolish(fold ? "fold" : "section");
      } else {
        updateRoom(scene, tasks.some(task => task.tool === "type") ? "type" : "draw");
        const count = shortHero ? 5 : phase === "visit"
          ? agents.length
          : compact.matches
            ? clamp(6 + Math.round(velocity * 1.5), 6, 9)
            : clamp(18 + Math.round(velocity * 5) + Math.max(0, tasks.length - 4), 18, 30);
        if (phase === "build") {
          maxAgentsTracked = Math.max(maxAgentsTracked, count);
          ensureAgents(count);
        }
        ruler();
        guides(tasks);
        tasks.forEach((task, index) => outline(task, index < (compact.matches ? 3 : 10)));
        if (model === "a") for (const task of tasks) {
          if (task.tool !== "cross") continue;
          const { rect, progress } = task;
          const left = rect.left;
          const right = mix(rect.left, rect.right, progress);
          const y = Math.max(29, rect.top - 8);
          ctx.strokeStyle = theme.guide;
          ctx.beginPath();
          ctx.moveTo(left, y - 4); ctx.lineTo(left, y + 4);
          ctx.moveTo(left, y); ctx.lineTo(right, y);
          ctx.moveTo(right, y - 4); ctx.lineTo(right, y + 4);
          ctx.stroke();
        }
        if (model === "b") for (const task of tasks) {
          if (task.tool !== "type" || !task.job.node.matches("h1 > span")) continue;
          const glyphs = "A8F#E02?/";
          const offset = Math.floor(age / 46) % glyphs.length;
          ctx.font = "500 13px monospace";
          ctx.fillStyle = theme.accent;
          ctx.fillText(glyphs.slice(offset, offset + 2), Math.min(task.cursor[0] + 9, width - 26), task.cursor[1] - 7);
        }
        moveAgents(tasks, count, step);
        const label = count + " agents · " + built + " / " + total + " layers";
        if (readout.textContent !== label) readout.textContent = label;
        if (hint.textContent) hint.textContent = "";
        raf = requestAnimationFrame(frame);
        return;
      }
    }

    if (phase === "polish") {
      updateRoom(polishKind === "fold" ? heroScene : visitScene, "draw");
      const limit = polishKind === "section" ? SECTION_POLISH_MS : POLISH_MS;
      const t = clamp((age - phaseAt) / limit);
      trackPolish(t);
      drawPolishMarks(t);
      drawPolishGuides(t);
      drawCrew(step, (item, curve) => {
        if (curve < 0.72) return "arrow";
        if (item.role === "select") return "type";
        if (item.role === "align") return "cross";
        return "arrow";
      });
      if (age - phaseAt >= limit) {
        beginConverge();
        updateRoom();
      }
    } else if (phase === "converge") {
      drawCrew(step, () => "arrow");
      if (age - phaseAt >= CONVERGE_MS) beginExit();
    } else if (phase === "exit") {
      drawExit();
      if (age - phaseAt >= EXIT_MS) {
        enterRest();
        updateRoom();
        if (playing && (touring || queuedScene())) raf = requestAnimationFrame(frame);
        return;
      }
    } else if (phase === "rest") {
      if (playing && touring) raf = requestAnimationFrame(frame);
      else previous = null;
      return;
    }

    if (playing) raf = requestAnimationFrame(frame);
  }

  switcher.addEventListener("click", () => {
    if (playing) {
      stop();
      return;
    }
    window.scrollTo(0, 0);
    start();
  });
  document.querySelector("#build-skip").addEventListener("click", () => { stop(); switcher.focus(); });
  rate.addEventListener("change", () => { speed = Number(rate.value); });
  tour.addEventListener("click", () => {
    updateTour(!touring);
    if (touring && playing && phase === "rest") {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    }
  });
  for (const event of ["wheel", "touchstart"]) {
    addEventListener(event, e => { if (touring && !panel.contains(e.target)) updateTour(false); }, { passive: true });
  }
  addEventListener("scroll", () => {
    if (!playing) return;
    furthestScroll = Math.max(furthestScroll, scrollY);
    if (phase !== "rest" || !queuedScene()) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }, { passive: true });
  addEventListener("error", event => { root.dataset.swarmError = event.message || "error"; });
  addEventListener("pointermove", e => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
  document.addEventListener("pointerleave", () => { pointer.x = pointer.y = -1000; });
  addEventListener("resize", () => {
    if (!playing) return;
    fit();
    if (phase === "rest" && queuedScene()) {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    }
  });
  compact.addEventListener("change", () => {
    for (const scene of scenes) for (const job of scene.jobs) delete job.keys;
    if (playing) start();
  });
  reduced.addEventListener("change", () => { stop(); });

  if ((location.hash && !shortHero) || reduced.matches) stop();
  else start();
})();
