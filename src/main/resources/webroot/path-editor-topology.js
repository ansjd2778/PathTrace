// 三维拓扑查看器（编辑器内嵌界面）
// 渲染策略：优先使用本地 Three.js（webroot/vendor/three.min.js 或 webroot/three.min.js），
// 若文件不存在则自动回退到内置 Canvas 2D 投影渲染，保证离线也能用。
// 功能：右上角按钮打开；左上角「返回主界面」；读取游戏内最新选区 → 扫描 → 每个方块一个浅蓝色立方体。
(function () {
  "use strict";

  const THREE_URLS = ["./vendor/three.min.js", "./three.min.js"];

  const state = {
    open: false,
    yaw: -0.7, pitch: 0.55, scale: 3.0, ox: 0, oy: 0,
    dragging: false, lastX: 0, lastY: 0,
    scanId: null, pollTimer: null,
    cubes: [],
    center: { x: 0, y: 0, z: 0 },
    blockId: "mishanguc:road*",
    three: null,          // { THREE, renderer, scene, camera, group, radius, target, dirty }
  };

  // ---------------- DOM ----------------
  const btn = document.createElement("button");
  btn.id = "topologyOpenBtn";
  btn.textContent = "🧊 三维拓扑";
  btn.style.cssText = "position:absolute;top:12px;right:88px;z-index:40;padding:9px 32px;font-size:17px;font-weight:800;border-radius:12px;letter-spacing:0.5px;" +
    "border-radius:8px;border:1px solid #2f7df6;background:#1e2a3a;color:#cfe3ff;cursor:pointer;" +
    "font-size:12px;font-weight:600;";
  btn.title = "读取游戏内最新选区并查看三维拓扑";

  const overlay = document.createElement("div");
  overlay.id = "topologyOverlay";
  overlay.style.cssText = "position:fixed;inset:0;z-index:9998;background:#e9ecef;display:none;" +
    "flex-direction:column;";

  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;align-items:center;gap:10px;padding:8px 12px;background:#f4f5f7;" +
    "border-bottom:1px solid #dcdfe4;flex:0 0 auto;";

  const backBtn = document.createElement("button");
  backBtn.textContent = "← 返回主界面";
  backBtn.style.cssText = "padding:8px 14px;border-radius:8px;border:1px solid #c9cdd4;" +
    "background:#ffffff;color:#1f2328;cursor:pointer;font-size:13px;font-weight:700;";

  const info = document.createElement("span");
  info.style.cssText = "color:#4b5563;font-size:12px;flex:1 1 auto;overflow:hidden;" +
    "text-overflow:ellipsis;white-space:nowrap;";
  info.textContent = "点击右侧按钮读取游戏内选区并扫描";

  const blockBtn = document.createElement("button");
  blockBtn.textContent = "⚙ 识别方块";
  blockBtn.style.cssText = "padding:8px 14px;border-radius:8px;border:1px solid #c9cdd4;" +
    "background:#ffffff;color:#1f2328;cursor:pointer;font-size:13px;font-weight:700;";

  const scanBtn = document.createElement("button");
  scanBtn.textContent = "🔍 读取选区并扫描";
  scanBtn.style.cssText = "padding:9px 18px;border-radius:8px;border:1px solid #2f6fd0;" +
    "background:#2f6fd0;color:#ffffff;cursor:pointer;font-size:14px;font-weight:800;";

  bar.appendChild(backBtn);
  bar.appendChild(info);
  bar.appendChild(blockBtn);
  bar.appendChild(scanBtn);

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "flex:1 1 auto;display:block;width:100%;height:100%;cursor:grab;";

  // ---------------- 白色设置弹窗 ----------------
  const popup = document.createElement("div");
  popup.style.cssText = "position:fixed;z-index:10000;display:none;width:380px;background:#ffffff;" +
    "color:#111827;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.45);padding:14px;" +
    "font-size:13px;font-family:system-ui,'Microsoft YaHei',sans-serif;";

  const popTitle = document.createElement("div");
  popTitle.textContent = "识别方块";
  popTitle.style.cssText = "font-weight:700;margin-bottom:8px;";

  const popHint = document.createElement("div");
  popHint.textContent = "填入方块 id（支持模组方块），例如 mishanguc:road";
  popHint.style.cssText = "color:#6b7280;font-size:11px;margin-bottom:8px;";

  const popInput = document.createElement("input");
  popInput.type = "text";
  popInput.placeholder = "namespace:block";
  popInput.style.cssText = "width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d1d5db;" +
    "border-radius:8px;font-size:13px;color:#111827;background:#fff;";

  const popFoot = document.createElement("div");
  popFoot.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:14px;";

  const popCancel = document.createElement("button");
  popCancel.textContent = "取消";
  popCancel.style.cssText = "padding:6px 12px;border-radius:8px;border:1px solid #d1d5db;background:#f9fafb;" +
    "color:#374151;cursor:pointer;font-size:12px;";

  const popSave = document.createElement("button");
  popSave.textContent = "保存";
  popSave.style.cssText = "padding:6px 16px;border-radius:8px;border:1px solid #15803d;background:#22c55e;" +
    "color:#ffffff;cursor:pointer;font-size:12px;font-weight:700;";

  popFoot.appendChild(popCancel);
  popFoot.appendChild(popSave);
  popup.appendChild(popTitle);
  popup.appendChild(popHint);
  popup.appendChild(popInput);
  popup.appendChild(popFoot);

  overlay.appendChild(bar);
  overlay.appendChild(canvas);

  function mount() {
    const host = document.querySelector(".map-wrap") || document.body;
    host.appendChild(btn);
    document.body.appendChild(overlay);
    document.body.appendChild(popup);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();

  // ---------------- 网络 ----------------
  async function api(path, options) {
    const resp = await fetch(path, Object.assign({ cache: "no-store" }, options || {}));
    const text = await resp.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
    return { ok: resp.ok, status: resp.status, json: json, text: text };
  }

  async function startScan() {
    scanBtn.disabled = true;
    scanBtn.textContent = "扫描中…";
    const sel = await api("/api/toposelect");
    const s = sel.json;
    if (!sel.ok || !s || !s.hasSelection) {
      info.textContent = "游戏内还没有选区：请先执行 /toposelect 然后左键点两个方块";
      scanBtn.disabled = false; scanBtn.textContent = "🔍 读取选区并扫描";
      return;
    }
    info.textContent = "正在提交扫描…";
    const r = await api("/api/toposcan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x1: s.x1, y1: s.y1, z1: s.z1, x2: s.x2, y2: s.y2, z2: s.z2, blockId: state.blockId,
      }),
    });
    const scanId = r.json && r.json.scanId;
    if (!scanId) {
      info.textContent = "提交失败：" + ((r.json && (r.json.error || r.json.message)) || r.status);
      scanBtn.disabled = false; scanBtn.textContent = "🔍 读取选区并扫描";
      return;
    }
    state.scanId = scanId;
    info.textContent = "扫描任务 " + scanId + " 已提交（方块 " + state.blockId + "）…";
    pollScan();
  }

  function pollScan() {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(async () => {
      const r = await api("/api/scans");
      const cur = ((r.json && r.json.scans) || []).find(x => x.scanId === state.scanId);
      if (!cur) { pollScan(); return; }
      if (cur.status === "running") {
        info.textContent = "扫描中…（已发现 " + cur.vertexCount + " 个方块）";
        pollScan(); return;
      }
      if (cur.status === "failed") {
        info.textContent = "扫描失败：" + (cur.message || "未知原因");
        scanBtn.disabled = false; scanBtn.textContent = "🔍 读取选区并扫描";
        return;
      }
      await loadTopology(state.scanId);
      scanBtn.disabled = false; scanBtn.textContent = "🔍 读取选区并扫描";
    }, 500);
  }

  async function loadTopology(scanId) {
    const r = await api("/api/topology?scanId=" + encodeURIComponent(scanId));
    if (!r.ok || !r.json) { info.textContent = "读取拓扑失败：" + r.status; return; }
    const data = r.json;
    if (data.status === "failed") { info.textContent = "扫描失败：" + (data.message || ""); return; }
    state.cubes = (data.vertices || []).map(v => ({ x: v.x, y: v.y, z: v.z }));
    info.textContent = state.cubes.length === 0
      ? "扫描完成：区域内没有匹配的方块（" + (data.message || "") + "）"
      : "扫描完成：方块 " + state.cubes.length + " 个，邻接边 " + (data.edgeCount || 0)
        + " 条，连通块 " + (data.componentCount || 0) + " 个 · 拖动旋转 / 滚轮缩放";
    fit();
    repaint();
  }

  // ---------------- Three.js 加载 ----------------
  function loadScript(src) {
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function tryLoadThree() {
    if (window.THREE) return true;
    for (const url of THREE_URLS) {
      // eslint-disable-next-line no-await-in-loop
      if (await loadScript(url)) return !!window.THREE;
    }
    return false;
  }

  async function initThree() {
    if (state.three) return state.three;
    const ok = await tryLoadThree();
    if (!ok) return null;
    const THREE = window.THREE;
    const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setClearColor(0xe9ecef, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 20000);
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const dir = new THREE.DirectionalLight(0xffffff, 0.75);
    dir.position.set(1, 1.6, 0.9);
    scene.add(dir);
    const group = new THREE.Group();
    scene.add(group);
    state.three = { THREE, renderer, scene, camera, group, radius: 100, target: new THREE.Vector3() };
    return state.three;
  }

  function buildThreeCubes(t) {
    const { THREE, group } = t;
    while (group.children.length) {
      const c = group.children.pop();
      if (c.geometry) c.geometry.dispose();
    }
    if (state.cubes.length === 0) return;
    // 一个方块 = 一个完整立方体（浅蓝色），共享几何体与材质，性能更好
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0x4a86e8 });
    // 超过 15000 个用 InstancedMesh，避免对象爆炸
    if (state.cubes.length > 15000) {
      const inst = new THREE.InstancedMesh(geo, mat, state.cubes.length);
      const m = new THREE.Matrix4();
      for (let i = 0; i < state.cubes.length; i++) {
        const c = state.cubes[i];
        m.makeTranslation(c.x + 0.5, c.y + 0.5, c.z + 0.5);
        inst.setMatrixAt(i, m);
      }
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    } else {
      for (const c of state.cubes) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(c.x + 0.5, c.y + 0.5, c.z + 0.5);
        group.add(mesh);
      }
    }
    // 邻接边的淡色描边（可选，方块较多时省略以保帧率）
    if (state.cubes.length <= 8000) {
      const lineMat = new THREE.LineBasicMaterial({ color: 0x1f3f6a, transparent: true, opacity: 0.55 });
      const boxes = new THREE.EdgesGeometry(geo);
      for (const c of state.cubes) {
        const line = new THREE.LineSegments(boxes, lineMat);
        line.position.set(c.x + 0.5, c.y + 0.5, c.z + 0.5);
        group.add(line);
      }
    }
    // 重建立方体清空了整个 group，小红旗必须跟着重画，否则会丢失
    if (typeof renderFlags === "function") renderFlags();
  }

  function renderThree() {
    const t = state.three;
    if (!t) return false;
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600;
    t.renderer.setSize(w, h, false);
    t.camera.aspect = w / h;
    const d = t.radius * 2.1;
    const yaw = state.yaw, pitch = state.pitch;
    t.camera.position.set(
      t.target.x + d * Math.cos(pitch) * Math.sin(yaw),
      t.target.y + d * Math.sin(pitch),
      t.target.z + d * Math.cos(pitch) * Math.cos(yaw)
    );
    t.camera.lookAt(t.target);
    t.camera.updateProjectionMatrix();
    t.renderer.render(t.scene, t.camera);
    return true;
  }

  // ---------------- 内置 Canvas 2D 渲染（回退） ----------------
  function project(x, y, z) {
    const dx = x - state.center.x, dy = y - state.center.y, dz = z - state.center.z;
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const rx = dx * cy - dz * sy;
    const rz = dx * sy + dz * cy;
    const ry = dy * cp - rz * sp;
    const rz2 = dy * sp + rz * cp;
    return { x: rx * state.scale + state.ox, y: -ry * state.scale + state.oy, depth: rz2 };
  }

  // ---------------- 左键拖拽旋转（相机轨道） ----------------
  (function bindOrbitDrag() {
    let dragging = false, lastX = 0, lastY = 0;
    canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      canvas.style.cursor = "grabbing";
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      state.yaw += dx * 0.01;
      state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch + dy * 0.01));
      if (state.three) { state.three.dirty = true; renderThree(); } else { drawCanvas(); }
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      canvas.style.cursor = "grab";
    });
    canvas.style.cursor = "grab";
  })();
  // ---------------- 左键双击：把视角移动到该处 ----------------
  (function bindDoubleClickFocus() {
    canvas.addEventListener("dblclick", (e) => {
      const t = state.three;
      if (!t) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new t.THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const rc = new t.THREE.Raycaster();
      rc.setFromCamera(ndc, t.camera);
      let point = null;
      const hits = rc.intersectObjects(t.group.children, true);
      if (hits.length > 0) {
        point = hits[0].point.clone();
      } else {
        // 没命中方块：与过当前视点的水平面求交，避免双击空白处无反应
        const plane = new t.THREE.Plane(new t.THREE.Vector3(0, 1, 0), -t.target.y);
        const tmp = new t.THREE.Vector3();
        if (rc.ray.intersectPlane(plane, tmp)) point = tmp.clone();
      }
      if (!point) return;
      const from = t.target.clone();
      const to = point.clone();
      const t0 = performance.now();
      const DURATION = 260;
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / DURATION);
        const ease = k * k * (3 - 2 * k);
        t.target.copy(from).lerp(to, ease);
        state.center.x = t.target.x;
        state.center.y = t.target.y;
        state.center.z = t.target.z;
        renderThree();
        if (k < 1) requestAnimationFrame(step);
      };
      step();
      e.preventDefault();
    });
  })();
  function drawCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0b1220"; ctx.fillRect(0, 0, w, h);
    state.ox = w / 2; state.oy = h / 2;
    if (state.cubes.length === 0) {
      ctx.fillStyle = "#33415a";
      ctx.font = "13px system-ui,'Microsoft YaHei',sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("还没有拓扑数据：先点「读取选区并扫描」", w / 2, h / 2);
      return;
    }
    const sorted = state.cubes.map(c => ({ c: c, p: project(c.x, c.y, c.z) }));
    sorted.sort((a, b) => a.p.depth - b.p.depth);
    const s = state.scale * 0.5;
    for (const it of sorted) {
      const c = it.c;
      const k = [
        project(c.x - s, c.y + s, c.z - s), project(c.x + s, c.y + s, c.z - s),
        project(c.x + s, c.y + s, c.z + s), project(c.x - s, c.y + s, c.z + s),
        project(c.x - s, c.y - s, c.z - s), project(c.x + s, c.y - s, c.z - s),
        project(c.x + s, c.y - s, c.z + s), project(c.x - s, c.y - s, c.z + s),
      ];
      fillQuad(ctx, k[0], k[1], k[2], k[3], "#bfe3ff");
      fillQuad(ctx, k[1], k[5], k[6], k[2], "#8fc7f5");
      fillQuad(ctx, k[2], k[6], k[7], k[3], "#6fb3ea");
      ctx.strokeStyle = "rgba(30,64,110,0.55)"; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.moveTo(k[0].x, k[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(k[i].x, k[i].y);
      ctx.closePath(); ctx.stroke();
    }
  }

  function fillQuad(ctx, a, b, c, d, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
    ctx.closePath(); ctx.fill();
  }

  // ---------------- 相机适配 ----------------
  function bounds() {
    if (state.cubes.length === 0) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const c of state.cubes) {
      if (c.x < minX) minX = c.x; if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y; if (c.y > maxY) maxY = c.y;
      if (c.z < minZ) minZ = c.z; if (c.z > maxZ) maxZ = c.z;
    }
    return { minX, minY, minZ, maxX, maxY, maxZ };
  }

  function fit() {
    const b = bounds();
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600;
    if (!b) { state.center = { x: 0, y: 0, z: 0 }; return; }
    state.center = {
      x: (b.minX + b.maxX) / 2 + 0.5,
      y: (b.minY + b.maxY) / 2 + 0.5,
      z: (b.minZ + b.maxZ) / 2 + 0.5,
    };
    const span = Math.max(1, b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
    state.scale = Math.max(0.5, (Math.min(w, h) * 0.55) / span);
    if (state.three) {
      state.three.radius = Math.max(2, span * 0.62);
      state.three.target.set(state.center.x, state.center.y, state.center.z);
    }
  }

  let threeReady = false;

  async function repaint() {
    if (!threeReady) {
      const t = await initThree();
      threeReady = !!t;
      if (threeReady) {
        buildThreeCubes(t);
        fit();
        info.textContent += threeReady ? " · 渲染：Three.js ✓" : " · 渲染：内置投影";
      }
    }
    if (threeReady) { buildThreeCubes(state.three); renderThree(); }
    else drawCanvas();
  }

  // ---------------- 交互 ----------------
  function openOverlay() {
    state.open = true;
    overlay.style.display = "flex";
    requestAnimationFrame(() => { repaint(); });
    api("/api/topoblocksetting").then(r => {
      if (r.ok && r.json && r.json.blockId) state.blockId = r.json.blockId;
    }).catch(() => {});
  }

  function closeOverlay() {
    state.open = false;
    overlay.style.display = "none";
    popup.style.display = "none";
    clearTimeout(state.pollTimer);
  }

  btn.addEventListener("click", openOverlay);
  backBtn.addEventListener("click", closeOverlay);
  scanBtn.addEventListener("click", () => {
    startScan().catch(e => { info.textContent = "出错了：" + e.message; });
  });

  blockBtn.addEventListener("click", (e) => {
    popInput.value = state.blockId;
    popup.style.display = "block";
    const r = e.target.getBoundingClientRect();
    popup.style.left = Math.max(12, Math.min(window.innerWidth - 400, r.right - 380)) + "px";
    popup.style.top = (r.bottom + 6) + "px";
    popInput.focus(); popInput.select();
  });

  popCancel.addEventListener("click", () => { popup.style.display = "none"; });

  popSave.addEventListener("click", async () => {
    const value = (popInput.value || "").trim();
    if (!value) { popHint.textContent = "请填写方块 id"; popHint.style.color = "#dc2626"; return; }
    const r = await api("/api/topoblocksetting", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blockId: value }),
    });
    const saved = r.json || null;
    const savedOk = !!(saved && (saved.blockId || saved.ok === true));
    if (savedOk) {
      state.blockId = saved.blockId || value;
      popup.style.display = "none";
      info.textContent = "识别方块已保存：<" + state.blockId + ">"
        + (saved.stale ? "（旧值已失效，已回退默认）" : "");
    } else {
      const reason = (saved && saved.error) || (r.text || "").slice(0, 120)
        || ("HTTP " + r.status + "（响应为空）");
      popHint.textContent = "保存失败：" + reason;
      popHint.style.color = "#dc2626";
    }
  });

  canvas.addEventListener("mousedown", (e) => {
    state.dragging = true;
    state.lastX = e.clientX; state.lastY = e.clientY;
    canvas.style.cursor = "grabbing";
  });
  window.addEventListener("mousemove", (e) => {
    if (!state.dragging) return;
    const dx = e.clientX - state.lastX, dy = e.clientY - state.lastY;
    state.lastX = e.clientX; state.lastY = e.clientY;
    state.yaw += dx * 0.01;
    state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch + dy * 0.01));
    if (state.open) repaint();
  });
  window.addEventListener("mouseup", () => {
    state.dragging = false; canvas.style.cursor = "grab";
  });
  canvas.addEventListener("wheel", (e) => {
    if (!state.open) return;
    e.preventDefault();
    const k = e.deltaY < 0 ? 0.9 : 1.1;
    if (state.three) {
      state.three.radius = Math.max(1.5, Math.min(5000, state.three.radius * k));
    } else {
      state.scale = Math.max(0.2, Math.min(60, state.scale / k));
    }
    repaint();
  }, { passive: false });

  window.addEventListener("resize", () => { if (state.open) repaint(); });

  console.log("[Topology] 三维拓扑查看器已就绪（优先 Three.js，缺失时回退内置投影）");

// ---------------- 道路节点打点 + 导入编辑器 ----------------
const MARKER_STORAGE_KEY = "pathTracing.topologyMarkers.v1";
state.markers = loadMarkers();   // 测试阶段先本地暂存，上线后改走服务器文件系统
state.markerMode = false;
state.flagGroup = null;

const bottomBar = document.createElement("div");
bottomBar.style.cssText = "position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;"
  + "gap:12px;padding:10px 16px;background:#f4f5f7;border-top:1px solid #dcdfe4;z-index:5;";

const markerBtn = document.createElement("button");
markerBtn.textContent = "📍 创建道路节点";
markerBtn.style.cssText = "padding:9px 18px;border-radius:8px;border:1px solid #c9cdd4;"
  + "background:#ffffff;color:#1f2328;cursor:pointer;font-size:14px;font-weight:700;";

const markerInfo = document.createElement("span");
markerInfo.style.cssText = "color:#4b5563;font-size:13px;flex:1 1 auto;";
markerInfo.textContent = "开启后点击拓扑方块即可打点";

const importBtn = document.createElement("button");
importBtn.textContent = "⬆ 将点导入编辑器";
importBtn.style.cssText = "padding:10px 24px;border-radius:10px;border:1px solid #1f8f5f;"
  + "background:#2fbf71;color:#ffffff;cursor:pointer;font-size:15px;font-weight:800;";

const deleteBtn = document.createElement("button");
deleteBtn.textContent = "🗑 删除选点";
deleteBtn.style.cssText = "padding:9px 18px;border-radius:8px;border:1px solid #c9cdd4;"
  + "background:#ffffff;color:#1f2328;cursor:pointer;font-size:14px;font-weight:700;";

bottomBar.appendChild(markerBtn);
bottomBar.appendChild(deleteBtn);
bottomBar.appendChild(markerInfo);
bottomBar.appendChild(importBtn);
overlay.appendChild(bottomBar);

function updateMarkerInfo() {
  if (state.markerMode) {
    markerInfo.textContent = "打点中：已标记 " + state.markers.length + " 个（点击方块放置红旗）";
    markerBtn.style.background = "#ffe9c7";
    markerBtn.style.borderColor = "#e0a44a";
  } else {
    markerInfo.textContent = "已标记 " + state.markers.length + " 个 · 点左侧按钮进入打点模式";
    markerBtn.style.background = "#ffffff";
    markerBtn.style.borderColor = "#c9cdd4";
  }
}

markerBtn.addEventListener("click", () => {
  state.markerMode = !state.markerMode;
  updateMarkerInfo();
});

/** 生成"N1/N2..."编号贴片（Sprite，始终面向相机）。 */
function makeNumberSprite(THREE, text) {
  const c = document.createElement("canvas");
  c.width = 64; c.height = 32;
  const g2 = c.getContext("2d");
  g2.fillStyle = "rgba(255,255,255,0.94)";
  g2.fillRect(0, 0, 64, 32);
  g2.strokeStyle = "#c9cdd4";
  g2.lineWidth = 2;
  g2.strokeRect(1, 1, 62, 30);
  g2.fillStyle = "#a12f2f";
  g2.font = "bold 20px sans-serif";
  g2.textAlign = "center";
  g2.textBaseline = "middle";
  g2.fillText(text, 32, 17);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.6, 0.8, 1);
  return sprite;
}

function renderFlags() {
  const t = state.three;
  if (!t) return;
  if (state.flagGroup) {
    t.group.remove(state.flagGroup);
    state.flagGroup = null;
  }
  const g = new t.THREE.Group();
  const poleMat = new t.THREE.MeshLambertMaterial({ color: 0x5b5b5b });
  const flagMat = new t.THREE.MeshLambertMaterial({ color: 0xe23b3b });
  state.markers.forEach((m, idx) => {
    const pole = new t.THREE.Mesh(new t.THREE.CylinderGeometry(0.06, 0.06, 1.4, 6), poleMat);
    pole.position.set(m.x + 0.5, m.y + 1.7, m.z + 0.5);
    const flag = new t.THREE.Mesh(new t.THREE.ConeGeometry(0.42, 0.75, 4), flagMat);
    flag.position.set(m.x + 0.5, m.y + 2.65, m.z + 0.5);
    g.add(pole);
    g.add(flag);
    const numSprite = makeNumberSprite(t.THREE, "N" + (idx + 1));
    numSprite.position.set(m.x + 0.5, m.y + 3.4, m.z + 0.5);
    g.add(numSprite);
  });
  state.flagGroup = g;
  t.group.add(g);
  renderThree();
}

// 单击打点（拖拽不算点击）
let markerDragDist = 0;
let markerDown = false;
canvas.addEventListener("mousedown", () => { markerDown = true; markerDragDist = 0; });
canvas.addEventListener("mousemove", (e) => { if (markerDown) markerDragDist += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0); });
window.addEventListener("mouseup", () => { markerDown = false; });

canvas.addEventListener("click", (e) => {
  if ((!state.markerMode && !state.deleteMode) || !state.three) return;
  if (markerDragDist > 6) return;
  const t = state.three;
  const rect = canvas.getBoundingClientRect();
  const ndc = new t.THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  const rc = new t.THREE.Raycaster();
  rc.setFromCamera(ndc, t.camera);
  const hits = rc.intersectObjects(t.group.children, true);
  if (hits.length === 0) return;
  // 取精确方块坐标：优先用实例矩阵（射线命中点是立方体表面，打顶面会让 floor(y) 偏一格）
  let bx, by, bz;
  const hitInfo = hits[0];
  if (hitInfo.instanceId !== undefined && hitInfo.object && hitInfo.object.isInstancedMesh) {
    const mtx = new t.THREE.Matrix4();
    hitInfo.object.getMatrixAt(hitInfo.instanceId, mtx);
    const pos = new t.THREE.Vector3().setFromMatrixPosition(mtx);
    bx = Math.round(pos.x - 0.5);
    by = Math.round(pos.y - 0.5);
    bz = Math.round(pos.z - 0.5);
  } else {
    bx = Math.floor(hitInfo.point.x);
    by = Math.floor(hitInfo.point.y - 1.0e-4);
    bz = Math.floor(hitInfo.point.z);
  }
  
  if (state.deleteMode) {
    const before = state.markers.length;
    state.markers = state.markers.filter(m => !(m.x === bx && m.y === by && m.z === bz));
    if (state.markers.length !== before) {
      renderFlags();
      updateMarkerInfo();
    } else {
      markerInfo.textContent = "这个方块上没有选点";
    }
    return;
  }
  if (state.markers.some(m => m.x === bx && m.y === by && m.z === bz)) return;
  state.markers.push({ x: bx, y: by, z: bz });
  saveMarkers();
  renderMarkerList();
  renderFlags();
  updateMarkerInfo();
});

importBtn.addEventListener("click", () => {
  if (state.markers.length === 0) {
    info.textContent = "还没有打点：先点「创建道路节点」再点方块";
    return;
  }
  const bridge = window.__pathEditorBridge;
  if (!bridge || typeof bridge.addNodes !== "function") {
    info.textContent = "编辑器桥不可用，请 Ctrl+F5 刷新页面";
    return;
  }
  const n = bridge.addNodes(state.markers);
  state.markers = [];
  saveMarkers();
  renderMarkerList();
  renderFlags();
  updateMarkerInfo();
  closeOverlay();
  info.textContent = "已导入 " + n + " 个道路节点到编辑器";
});


// ---------------- 标记持久化 / 列表 / 撤销 / 三维编号 ----------------
function loadMarkers() {
  try {
    const raw = localStorage.getItem(MARKER_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(m => m && Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.z))
      .map(m => ({ x: Math.round(m.x), y: Math.round(m.y), z: Math.round(m.z) }));
  } catch (e) {
    return [];
  }
}

function saveMarkers() {
  try {
    localStorage.setItem(MARKER_STORAGE_KEY, JSON.stringify(state.markers));
  } catch (e) { /* 存储不可用时静默忽略 */ }
}

// 标记列表面板（可折叠，挂在覆盖层右侧）
const markerPanel = document.createElement("div");
markerPanel.style.cssText = "position:absolute;right:12px;top:64px;width:200px;max-height:45%;"
  + "overflow:auto;background:rgba(255,255,255,0.96);border:1px solid #c9cdd4;border-radius:10px;"
  + "padding:8px;font-size:12px;color:#1f2328;display:none;z-index:6;box-shadow:0 4px 16px rgba(0,0,0,0.12);";
overlay.appendChild(markerPanel);

function focusMarker(m) {
  const t = state.three;
  if (!t) return;
  t.target.set(m.x + 0.5, m.y + 0.5, m.z + 0.5);
  state.center.x = t.target.x;
  state.center.y = t.target.y;
  state.center.z = t.target.z;
  renderThree();
}

function renderMarkerList() {
  markerPanel.innerHTML = "";
  const title = document.createElement("div");
  title.textContent = "已标记 " + state.markers.length + " 个";
  title.style.cssText = "font-weight:700;margin-bottom:6px;";
  markerPanel.appendChild(title);
  state.markers.forEach((m, idx) => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 0;cursor:pointer;";
    const label = document.createElement("span");
    label.textContent = "N" + (idx + 1) + "  (" + m.x + ", " + m.y + ", " + m.z + ")";
    label.style.cssText = "flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    label.addEventListener("click", () => focusMarker(m));
    const del = document.createElement("button");
    del.textContent = "×";
    del.style.cssText = "border:none;background:#f3d6d6;color:#a12f2f;border-radius:6px;cursor:pointer;"
      + "width:20px;height:20px;line-height:18px;padding:0;font-weight:700;";
    del.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.markers.splice(idx, 1);
      saveMarkers();
      renderFlags();
      renderMarkerList();
      updateMarkerInfo();
    });
    row.appendChild(label);
    row.appendChild(del);
    markerPanel.appendChild(row);
  });
}

// 撤销 / 列表 按钮
const undoBtn = document.createElement("button");
undoBtn.textContent = "↩ 撤销";
undoBtn.style.cssText = "padding:9px 14px;border-radius:8px;border:1px solid #c9cdd4;"
  + "background:#ffffff;color:#1f2328;cursor:pointer;font-size:14px;font-weight:700;";
undoBtn.addEventListener("click", () => undoLastMarker());

const listBtn = document.createElement("button");
listBtn.textContent = "📋 列表";
listBtn.style.cssText = "padding:9px 14px;border-radius:8px;border:1px solid #c9cdd4;"
  + "background:#ffffff;color:#1f2328;cursor:pointer;font-size:14px;font-weight:700;";
listBtn.addEventListener("click", () => {
  const show = markerPanel.style.display !== "block";
  markerPanel.style.display = show ? "block" : "none";
  if (show) renderMarkerList();
});

bottomBar.insertBefore(undoBtn, markerInfo);
bottomBar.insertBefore(listBtn, markerInfo);

function undoLastMarker() {
  if (state.markers.length === 0) {
    markerInfo.textContent = "没有可撤销的标记";
    return;
  }
  const removed = state.markers.pop();
  saveMarkers();
  renderFlags();
  renderMarkerList();
  updateMarkerInfo();
  markerInfo.textContent = "已撤销 N" + (state.markers.length + 1)
    + "（" + removed.x + ", " + removed.y + ", " + removed.z + "）";
}

// Ctrl+Z 撤销最后一个标记
window.addEventListener("keydown", (e) => {
  if (!state.open) return;
  if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
    e.preventDefault();
    undoLastMarker();
  }
});

renderMarkerList();
updateMarkerInfo();

})();
