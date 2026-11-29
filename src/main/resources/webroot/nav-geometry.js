const WALK_SPEED_MPM = 78;
const ACCESS_DRIVE_SPEED_MPM = 55;
const TRAFFIC_PROFILE = {
  "RD001-SEG1": "clear",
  "RD001-SEG2": "busy",
  "RD001-SEG3": "clear",
  "RD002-SEG1": "moderate",
  "RD002-SEG2": "slow",
  "RD002-SEG3": "moderate",
  "RD003-SEG1": "clear",
  "RD003-SEG2": "clear",
  "RD004-SEG1": "clear",
  "RD005-SEG1": "moderate",
  "RD010-SEG1": "clear",
  "RD011-SEG1": "moderate"
};

const TRAFFIC_FACTOR = {
  clear: 1,
  moderate: 1.16,
  busy: 1.34,
  slow: 1.55
};

// ============================================================
//  最小堆 — Dijkstra O((V+E)log V) 优化
// ============================================================
class MinHeap {
  constructor() { this.data = []; }
  size() { return this.data.length; }
  push(id, dist) {
    this.data.push({ id, dist });
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].dist <= this.data[i].dist) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }
  pop() {
    if (this.data.length === 0) return null;
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let smallest = i, l = 2 * i + 1, r = 2 * i + 2;
        if (l < n && this.data[l].dist < this.data[smallest].dist) smallest = l;
        if (r < n && this.data[r].dist < this.data[smallest].dist) smallest = r;
        if (smallest === i) break;
        [this.data[i], this.data[smallest]] = [this.data[smallest], this.data[i]];
        i = smallest;
      }
    }
    return top;
  }
}

function parseIdFromPath(path) {
  // Extract filename without extension, pure ID (no parentheses)
  const parts = path.replace(/\\/g, '/').split('/');
  const filename = parts[parts.length - 1];
  return filename.replace(/\.json$/i, '');
}

function splitName(value) {
  const [zh = value, en = ""] = String(value || "").split("|");
  return { zh, en };
}

function to2D(coord) {
  if (!Array.isArray(coord)) return { x: 0, z: 0 };
  if (coord.length === 2) return { x: coord[0], z: coord[1] };
  return { x: coord[0], z: coord[2] };
}

function coordKey(x, z) { return `${x}|${z}`; }

function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function getCrossLayerInstruction(edges, edgeIndex) {
  const edge = edges?.[edgeIndex];
  if (!edge?.crossLayer) return null;
  const fromLayer = edge.startElevationLayer || edge.elevationLayer || "GROUND";
  const toLayer = edge.endElevationLayer || edge.elevationLayer || "GROUND";
  if (fromLayer === toLayer) return null;
  const isGroundElevated = new Set([fromLayer, toLayer]).size === 2
    && [fromLayer, toLayer].includes("GROUND")
    && [fromLayer, toLayer].includes("ELEVATED");
  if (edge.transitionMode !== "RAMP" || !isGroundElevated) {
    if (fromLayer === "GROUND" && toLayer === "ELEVATED") return "BRIDGE_UP";
    if (fromLayer === "ELEVATED" && toLayer === "GROUND") return "BRIDGE_DOWN";
    if (fromLayer === "GROUND" && toLayer === "UNDERGROUND") return "TUNNEL_ENTER";
    if (fromLayer === "UNDERGROUND" && toLayer === "GROUND") return "TUNNEL_EXIT";
    return null;
  }

  let incoming = null;
  for (let i = edgeIndex - 1; i >= 0; i--) {
    const path = edges[i]?.path || [];
    if (path.length >= 2) { incoming = path; break; }
  }
  let outgoing = edge.path || [];
  const rampDx = outgoing.length >= 2 ? outgoing[outgoing.length - 1].x - outgoing[0].x : 0;
  const rampDz = outgoing.length >= 2 ? outgoing[outgoing.length - 1].z - outgoing[0].z : 0;
  if (Math.hypot(rampDx, rampDz) < 0.1) {
    for (let i = edgeIndex + 1; i < edges.length; i++) {
      const path = edges[i]?.path || [];
      if (path.length >= 2) { outgoing = path; break; }
    }
  }
  if (!incoming || outgoing.length < 2) return "RAMP_STRAIGHT";
  const inA = incoming[incoming.length - 2], inB = incoming[incoming.length - 1];
  const outA = outgoing[0], outB = outgoing[1];
  const dx1 = inB.x - inA.x, dz1 = inB.z - inA.z;
  const dx2 = outB.x - outA.x, dz2 = outB.z - outA.z;
  const len1 = Math.hypot(dx1, dz1), len2 = Math.hypot(dx2, dz2);
  if (len1 < 0.1 || len2 < 0.1) return "RAMP_STRAIGHT";
  const sinAngle = (dx1 * dz2 - dz1 * dx2) / (len1 * len2);
  if (Math.abs(sinAngle) < 0.35) return "RAMP_STRAIGHT";
  return sinAngle > 0 ? "RAMP_RIGHT" : "RAMP_LEFT";
}

function sumPolylineDistance(points) {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += distance2D(points[i], points[i + 1]);
  return total;
}

function reversePolyline(points) {
  return [...points].reverse().map(p => ({ ...p }));
}

function estimateRoadMinutes(edge) {
  const tf = TRAFFIC_FACTOR[edge.traffic] || 1;
  const baseSpeedMpm = Math.max(88, edge.speedLimit * 2.25);
  return edge.distance / (baseSpeedMpm / tf);
}

function formatDistance(value) {
  if (value >= 1000) return `${(value / 1000).toFixed(1)} km`;
  return `${Math.round(value)} m`;
}

function formatMinutes(minutes) {
  if (minutes < 1) return "< 1 min";
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return `${h} h ${m} min`;
  }
  return `${Math.round(minutes)} min`;
}

function buildAdjacency(edges) {
  const adj = new Map();
  edges.forEach(e => {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e);
  });
  return adj;
}

// ============================================================
//  DATA LOADER
// ============================================================

export async function loadDemoData() {
  const startTime = performance.now();
  const resp = await fetch("./pmcms-manifest.json", { cache: "no-store" });
  if (!resp.ok) throw new Error("无法加载 demo 清单文件");
  const manifest = await resp.json();

  const entries = await Promise.all(
    manifest.files.map(async (f) => {
      const r = await fetch(encodeURI(f.path), { cache: "no-store" });
      if (!r.ok) throw new Error(`无法加载 ${f.path}`);
      return { ...f, id: parseIdFromPath(f.path), content: await r.json() };
    })
  );

  const cityEntry = entries.find(e => e.kind === "district");
  const districtEntry = entries.find(e => e.kind === "subdistrict");
  const operatorEntries = entries.filter(e => e.kind === "operator");
  const busRouteEntries = entries.filter(e => e.kind === "bus-route");
  const railLineEntries = entries.filter(e => e.kind === "rail-line");

  const cityKey = cityEntry ? Object.keys(cityEntry.content)[0] : "城市";
  const districtKey = districtEntry ? Object.keys(districtEntry.content)[0] : "区";

  const locations = entries.filter(e => e.kind === "location").map(e => {
    const n = splitName(e.content.name);
    return { id: e.id, name: e.content.name, nameZh: n.zh, nameEn: n.en,
      type: e.content.type, coord3d: e.content.coordinates,
      coord: to2D(e.content.coordinates), path: e.path, raw: e.content };
  });

  const roads = entries.filter(e => e.kind === "road").map(e => {
    const n = splitName(e.content.name);
    return { id: e.id, name: e.content.name, nameZh: n.zh, nameEn: n.en,
      path: e.path, raw: e.content,
      segments: e.content.point.map(s => {
        const coords3d = Array.isArray(s.coordinates) ? s.coordinates : [];
        const path = coords3d.map(c => to2D(c));
        const start = path[0], end = path[path.length - 1];
        const lanesArr = Array.isArray(s.lane_number) ? s.lane_number.slice() : [];
        if (lanesArr.length === 0) lanesArr.push({ speed_limit: "NONE", class_limit: "NONE" });
        const connectRoad = s.connect_road && typeof s.connect_road === "object"
          ? { id: s.connect_road.id || null,
              lane: Array.isArray(s.connect_road.lane) ? s.connect_road.lane.slice() : [],
              turn_direction: s.connect_road.turn_direction || "STRAIGHT" }
          : null;
        return { id: s.id, roadId: e.id, roadName: n.zh, start, end,
          startY: Array.isArray(coords3d[0]) && coords3d[0].length >= 3 ? coords3d[0][1] : 64,
          endY: Array.isArray(coords3d[coords3d.length - 1]) && coords3d[coords3d.length - 1].length >= 3 ? coords3d[coords3d.length - 1][1] : 64,
          pathY: coords3d.map(c => Array.isArray(c) && c.length >= 3 ? Number(c[1]) : 64),
          path,
          bidirectional: false,
          drivingDirection: s.driving_direction || "RIGHT",
          speedLimit: Number(s.speed_limit) || 40,
          laneCount: lanesArr.length,
          roadWidth: Number(s.roadWidth) > 0 ? Number(s.roadWidth) : Math.max(1, lanesArr.length) * 3,
          lanes: lanesArr,
          level: s.level || "REGULAR_ROAD",
          turnDirection: connectRoad?.turn_direction || "STRAIGHT",
          connectRoadId: connectRoad?.id || null,
          connectRoadLane: connectRoad?.lane || [],
          traffic: TRAFFIC_PROFILE[s.id] || "clear", raw: s };
      }) };
  });

  const busStops = entries.filter(e => e.kind === "bus-stop").map(e => {
    const n = splitName(e.content.information.name);
    return { id: e.content.id, name: e.content.information.name, nameZh: n.zh, nameEn: n.en,
      coord3d: e.content.information.coordinates, coord: to2D(e.content.information.coordinates),
      roadId: e.content.information.road_id, path: e.path, raw: e.content };
  });

  const operators = operatorEntries.map(e => ({
    id: e.content.id, name: e.content.name, ...splitName(e.content.name),
    colour: e.content.colour, path: e.path, raw: e.content
  }));

  const busRoutes = busRouteEntries.map(e => {
    // calling is now array[array[string]]; extract first direction as primary
    const rawCalling = e.content.calling;
    const primaryCalling = Array.isArray(rawCalling?.[0]) ? rawCalling[0] : (rawCalling || []);
    return {
      id: e.id, route: e.content.route, operatorIds: e.content.operator,
      calling: rawCalling, // keep full structure
      primaryCalling, // first direction for routing
      allDirections: Array.isArray(rawCalling?.[0]) ? rawCalling : [rawCalling],
      schedule: e.content.schedule,
      color: operators.find(o => o.id === e.content.operator?.[0])?.colour || "#2f7df6",
      path: e.path, raw: e.content
    };
  });

  const railLines = railLineEntries.map(e => {
    // calling is now array[array[object]]; extract first direction as primary
    const rawCalling = e.content.calling;
    const primaryDirection = Array.isArray(rawCalling?.[0]) ? rawCalling[0] : (rawCalling || []);
    return {
      id: e.content.id, name: e.content.name, ...splitName(e.content.name),
      operatorIds: e.content.operator,
      segments: primaryDirection.map((seg, i) => ({
        id: `${e.content.id}-${i+1}`, stationIds: seg.id,
        speedLimit: Number(seg.speed_limit) || 90,
        path: seg.coordinates.map(c => to2D(c))
      })),
      allDirections: Array.isArray(rawCalling?.[0]) ? rawCalling : [rawCalling],
      schedule: e.content.schedule, path: e.path, raw: e.content,
      color: operators.find(o => o.id === e.content.operator?.[0])?.colour || "#00a7a7"
    };
  });

  // RailLine's station list (deduplicated POI IDs in order)
  railLines.forEach(rl => {
    rl.stations = [];
    rl.segments.forEach(seg => {
      seg.stationIds.forEach(sid => {
        if (!rl.stations.includes(sid)) rl.stations.push(sid);
      });
    });
  });

  const city = cityEntry ? (() => {
    const n = splitName(cityEntry.content[cityKey].name);
    return { level: cityKey, id: cityEntry.content[cityKey].id, name: cityEntry.content[cityKey].name,
      ...n, border: cityEntry.content[cityKey].border_coordinates.map(c => to2D(c)),
      path: cityEntry.path, raw: cityEntry.content };
  })() : null;

  const district = districtEntry ? (() => {
    const n = splitName(districtEntry.content[districtKey].name);
    return { level: districtKey, id: districtEntry.content[districtKey].id, name: districtEntry.content[districtKey].name,
      ...n, border: districtEntry.content[districtKey].border_coordinates.map(c => to2D(c)),
      path: districtEntry.path, raw: districtEntry.content };
  })() : null;

  // Backwards compat: first bus route = busRoute, first rail = railLine
  const busRoute = busRoutes[0] || null;
  const railLine = railLines[0] || null;
  const operator = operators[0] || null;

  const loadMs = Math.round(performance.now() - startTime);
  return {
    manifest, entries, city, district, locations, roads, busStops,
    busRoutes, busRoute, railLines, railLine, operators, operator,
    stats: {
      fileCount: manifest.files.length, locationCount: locations.length,
      roadCount: roads.length, roadSegmentCount: roads.reduce((s, r) => s + r.segments.length, 0),
      busStopCount: busStops.length, busRouteCount: busRoutes.length,
      railLineCount: railLines.length, loadMs
    }
  };
}

// ============================================================
//  FILE TREE (unchanged, except multi-line support)
// ============================================================

export function buildFileTree(entries) {
  const root = { name: "demo", type: "folder", children: [] };
  entries.forEach(e => {
    const parts = e.path.split("/");
    let cursor = root;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      let next = cursor.children.find(c => c.name === part);
      if (!next) {
        next = { name: part, type: isFile ? "file" : "folder", path: isFile ? e.path : null,
          kind: isFile ? e.kind : null, entry: isFile ? e : null, children: isFile ? null : [] };
        cursor.children.push(next);
      }
      cursor = next;
    });
  });
  function sortNode(n) {
    if (!n.children) return;
    n.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    n.children.forEach(sortNode);
  }
  sortNode(root);
  return root;
}

// ============================================================
//  ROUTING MODEL
// ============================================================

// 2D line segment intersection in X-Z plane
function segmentXZIntersection(a1, a2, b1, b2) {
  const dx1 = a2.x - a1.x, dz1 = a2.z - a1.z;
  const dx2 = b2.x - b1.x, dz2 = b2.z - b1.z;
  const denom = dx1 * dz2 - dz1 * dx2;
  if (Math.abs(denom) < 1e-10) return null; // parallel or collinear
  const qx = b1.x - a1.x, qz = b1.z - a1.z;
  const t_a = (qx * dz2 - qz * dx2) / denom;
  const t_b = (qx * dz1 - qz * dx1) / denom;
  if (t_a < 0 || t_a > 1 || t_b < 0 || t_b > 1) return null;
  return { x: a1.x + t_a * dx1, z: a1.z + t_a * dz1, t_a, t_b };
}

function buildRoadPieces(dataset) {
  const legs = [];
  for (const road of (dataset.roads || [])) {
    for (const seg of (road.segments || [])) {
      const path = Array.isArray(seg.path) ? seg.path : [seg.start, seg.end];
      const pathY = Array.isArray(seg.pathY) ? seg.pathY : [];
      for (let i = 0; i < path.length - 1; i++) {
        const start = path[i], end = path[i + 1];
        if (!start || !end || (!seg.crossLayer && distance2D(start, end) < 1e-6)) continue;
        const elevationLayer = seg.elevationLayer || road.elevationLayer || "GROUND";
        legs.push({ road, seg, start, end,
          elevationLayer,
          startElevationLayer: seg.startElevationLayer || elevationLayer,
          endElevationLayer: seg.endElevationLayer || elevationLayer,
          crossLayer: !!seg.crossLayer,
          transitionMode: seg.transitionMode === "RAMP" ? "RAMP" : "GENERAL",
          legIndex: i, legCount: path.length - 1,
          startY: Number.isFinite(pathY[i]) ? pathY[i] : Number(seg.startY) || 64,
          endY: Number.isFinite(pathY[i + 1]) ? pathY[i + 1] : Number(seg.endY) || 64,
          cuts: [0, 1] });
      }
    }
  }
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      const a = legs[i], b = legs[j];
      if (a.crossLayer || b.crossLayer) continue;
      if (a.elevationLayer !== b.elevationLayer) continue;
      const hit = segmentXZIntersection(a.start, a.end, b.start, b.end);
      if (!hit) continue;
      const ay = a.startY + (a.endY - a.startY) * hit.t_a;
      const by = b.startY + (b.endY - b.startY) * hit.t_b;
      if (Math.abs(ay - by) > 2.5) continue;
      a.cuts.push(hit.t_a);
      b.cuts.push(hit.t_b);
    }
  }
  const pieces = [];
  const lerpPoint = (leg, t) => ({
    x: leg.start.x + (leg.end.x - leg.start.x) * t,
    z: leg.start.z + (leg.end.z - leg.start.z) * t
  });
  for (const leg of legs) {
    const cuts = [...new Set(leg.cuts.map(t => Math.round(t * 1e8) / 1e8))].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const start = lerpPoint(leg, cuts[i]);
      const end = lerpPoint(leg, cuts[i + 1]);
      if (!leg.crossLayer && distance2D(start, end) < 1e-6) continue;
      const verticalDistance = Math.abs(leg.endY - leg.startY) * (cuts[i + 1] - cuts[i]);
      pieces.push({ ...leg, start, end, path: [start, end],
        distance: Math.max(distance2D(start, end), leg.crossLayer ? verticalDistance || 8 : 0),
        connectRoadId: leg.legIndex === leg.legCount - 1 && cuts[i + 1] === 1
          ? (leg.seg.connectRoadId || null) : null });
    }
  }
  return pieces;
}

export function buildRoutingModel(dataset) {
  const nodes = new Map();
  const roadNodeIds = [];
  const directedEdges = [];

  function ensureNode(id, label, coord, type, data = {}) {
    if (!nodes.has(id)) {
      nodes.set(id, { id, label, x: coord.x, z: coord.z, type, data });
    }
    return nodes.get(id);
  }

  function addDirectedEdge(e) { directedEdges.push(e); }

  buildRoadPieces(dataset).forEach(piece => {
      const { road, seg } = piece;
      const layer = piece.elevationLayer || "GROUND";
      const startLayer = piece.startElevationLayer || layer;
      const endLayer = piece.endElevationLayer || layer;
      const startId = `road:${coordKey(piece.start.x, piece.start.z)}:${startLayer}`;
      const endId = `road:${coordKey(piece.end.x, piece.end.z)}:${endLayer}`;
      ensureNode(startId, `${road.nameZh} 节点`, piece.start, "road-node", { roadId: road.id });
      ensureNode(endId, `${road.nameZh} 节点`, piece.end, "road-node", { roadId: road.id });
      if (!roadNodeIds.includes(startId)) roadNodeIds.push(startId);
      if (!roadNodeIds.includes(endId)) roadNodeIds.push(endId);
      const dist = piece.distance;
      const base = { kind: "road", roadId: road.id, roadName: road.nameZh, segmentId: seg.id,
        speedLimit: seg.speedLimit, laneCount: seg.laneCount, roadWidth: seg.roadWidth, traffic: seg.traffic, distance: dist,
        elevationLayer: layer, startElevationLayer: startLayer, endElevationLayer: endLayer,
        crossLayer: !!piece.crossLayer, startY: piece.startY, endY: piece.endY,
        transitionMode: piece.transitionMode || "GENERAL",
        connectRoadId: piece.connectRoadId };
      addDirectedEdge({ ...base, from: startId, to: endId, path: piece.path.map(p => ({ ...p })) });
      if (seg.bidirectional) {
        addDirectedEdge({ ...base, from: endId, to: startId, path: reversePolyline(piece.path),
          startElevationLayer: endLayer, endElevationLayer: startLayer,
          startY: piece.endY, endY: piece.startY });
      }
  });

  function nearestRoadNode(coord) {
    let closest = null, closestDist = Infinity;
    roadNodeIds.forEach(nid => {
      const c = nodes.get(nid);
      const d = distance2D(coord, c);
      if (d < closestDist) { closestDist = d; closest = c; }
    });
    return { node: closest, distance: closestDist };
  }

  function attachPlace(entityId, label, coord, type, data) {
    ensureNode(entityId, label, coord, type, data);
    const { node: roadNode, distance } = nearestRoadNode(coord);
    if (!roadNode) return;
    const path = [coord, { x: roadNode.x, z: roadNode.z }];
    const base = { kind: "access", distance, roadName: "接驳步道", speedLimit: 15, traffic: "clear" };
    addDirectedEdge({ ...base, from: entityId, to: roadNode.id, path });
    addDirectedEdge({ ...base, from: roadNode.id, to: entityId, path: reversePolyline(path) });
  }

  dataset.locations.forEach(loc => attachPlace(loc.id, loc.nameZh, loc.coord, "poi", loc));
  dataset.busStops.forEach(stop => attachPlace(stop.id, stop.nameZh, stop.coord, "bus-stop", stop));

  return { nodes, edges: directedEdges, adjacency: buildAdjacency(directedEdges), junctionCoords: [] };
}

// ============================================================
//  EDGE COST / PATH DETAILS / DIJKSTRA
// ============================================================

function edgeCost(edge, mode) {
  if (mode === "walk") return edge.distance / WALK_SPEED_MPM;
  if (edge.kind === "access") return edge.distance / ACCESS_DRIVE_SPEED_MPM;
  return estimateRoadMinutes(edge);
}

function buildPathDetails(model, pathEdges) {
  const points = [];
  let totalDist = 0;
  pathEdges.forEach((e, i) => {
    totalDist += e.distance;
    const seg = i === 0 ? e.path : e.path.slice(1);
    seg.forEach(p => points.push({ ...p }));
  });
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  points.forEach(p => { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z; });
  return { points, distance: totalDist, bounds: points.length ? { minX, maxX, minZ, maxZ } : null };
}

function buildDriveOrWalkSteps(model, pathEdges, originId, destId, mode) {
  const steps = [];
  const originNode = model.nodes.get(originId);
  const destNode = model.nodes.get(destId);
  const verb = mode === "walk" ? "步行" : "行驶";
  steps.push({ type: "start", text: `从 ${originNode?.label || originId} 出发` });
  let currentGroup = null;
  pathEdges.forEach(e => {
    const label = e.kind === "road" ? e.roadName : "接驳步道";
    const text = e.kind === "road" ? `沿 ${label}${verb}` : `${verb}接入主路`;
    if (!currentGroup || currentGroup.key !== `${e.kind}-${label}`) {
      currentGroup = { key: `${e.kind}-${label}`, type: "segment", text, distance: 0 };
      steps.push(currentGroup);
    }
    currentGroup.distance += e.distance;
  });
  steps.push({ type: "end", text: `到达 ${destNode?.label || destId}` });
  return steps;
}

function dijkstra(model, originId, destId, mode) {
  const dists = new Map();
  const prev = new Map();
  const visited = new Set();
  const incoming = new Map();
  const stateNode = new Map();
  const heap = new MinHeap();
  const startState = `${originId}|START`;
  dists.set(startState, 0);
  stateNode.set(startState, originId);
  heap.push(startState, 0);
  let destinationState = null;

  while (heap.size() > 0) {
    const { id: stateKey } = heap.pop();
    if (visited.has(stateKey)) continue;
    visited.add(stateKey);
    const cur = stateNode.get(stateKey);
    if (cur === destId) { destinationState = stateKey; break; }
    const curDist = dists.get(stateKey);
    (model.adjacency.get(cur) || []).forEach((e, edgeIndex) => {
      if (mode === "drive" && e.kind !== "road" && e.kind !== "access") return;
      const inEdge = incoming.get(stateKey);
      if (inEdge?.connectRoadId && e.kind === "road"
          && e.roadId !== inEdge.connectRoadId && e.segmentId !== inEdge.connectRoadId) return;
      const nd = curDist + edgeCost(e, mode);
      const nextState = `${e.to}|${e.roadId || e.kind || "edge"}:${e.segmentId || edgeIndex}`;
      if (nd < (dists.get(nextState) ?? Infinity)) {
        dists.set(nextState, nd);
        stateNode.set(nextState, e.to);
        incoming.set(nextState, e);
        prev.set(nextState, { stateKey, edge: e });
        heap.push(nextState, nd);
      }
    });
  }

  if (originId === destId) destinationState = startState;
  if (!destinationState) return null;
  const pathEdges = [];
  let cursor = destinationState;
  while (cursor !== startState) {
    const link = prev.get(cursor);
    if (!link) break;
    pathEdges.unshift(link.edge);
    cursor = link.stateKey;
  }
  const details = buildPathDetails(model, pathEdges);
  return { mode, originId, destId, duration: dists.get(destinationState), distance: details.distance,
    points: details.points, bounds: details.bounds,
    steps: buildDriveOrWalkSteps(model, pathEdges, originId, destId, mode), edges: pathEdges };
}

// ============================================================
//  TRANSIT — MULTI-LINE + TRANSFER ROUTING
// ============================================================

function scheduleAverageWait(schedule) {
  if (!Array.isArray(schedule) || schedule.length === 0) return 5;
  const avg = schedule.reduce((s, item) => s + Number(item.frequency || 0), 0) / schedule.length;
  return Math.max(2, Math.round(avg / 120));
}

function findEntityStop(dataset, entityId) {
  const direct = dataset.busStops.find(s => s.id === entityId);
  if (direct) return direct;
  const loc = dataset.locations.find(l => l.id === entityId);
  if (!loc) return null;
  let closest = null, closestDist = Infinity;
  dataset.busStops.forEach(s => {
    const d = distance2D(loc.coord, s.coord);
    if (d < closestDist) { closestDist = d; closest = s; }
  });
  return closest;
}

// Build a transit adjacency graph across ALL bus routes
// node = stopId, edges = adjacent stop on same route (bidirectional)
function buildTransitGraph(dataset) {
  const adj = new Map();
  const routeNames = new Map();

  dataset.busRoutes.forEach(route => {
    routeNames.set(route.route, { calling: route.primaryCalling, color: route.color });
    // Build adjacency from ALL directions so both ways are routable
    route.allDirections.forEach(direction => {
      for (let i = 0; i < direction.length; i++) {
        if (!adj.has(direction[i])) adj.set(direction[i], []);
        if (i > 0) adj.get(direction[i]).push({ to: direction[i-1], routeName: route.route, routeId: route.id, color: route.color });
        if (i < direction.length - 1) adj.get(direction[i]).push({ to: direction[i+1], routeName: route.route, routeId: route.id, color: route.color });
      }
    });
  });

  return { adjacency: adj, routeNames };
}

function findTransitPath(dataset, originStopId, destStopId) {
  const { adjacency, routeNames } = buildTransitGraph(dataset);

  if (!adjacency.has(originStopId) || !adjacency.has(destStopId)) return null;

  // BFS to find shortest path by stop count
  const queue = [originStopId];
  const visited = new Set([originStopId]);
  const prev = new Map(); // stopId → { from, routeName }

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur === destStopId) break;
    const neighbors = adjacency.get(cur) || [];
    for (const n of neighbors) {
      if (!visited.has(n.to)) {
        visited.add(n.to);
        prev.set(n.to, { from: cur, routeName: n.routeName, color: n.color });
        queue.push(n.to);
      }
    }
  }

  if (!prev.has(destStopId)) return null;

  // Reconstruct
  const path = [];
  let cur = destStopId;
  while (cur !== originStopId) {
    const p = prev.get(cur);
    path.unshift({ stopId: cur, routeName: p.routeName, color: p.color });
    cur = p.from;
  }
  path.unshift({ stopId: originStopId, routeName: path[0]?.routeName || "", color: path[0]?.color || "" });

  // Group into segments by route (for transfer detection)
  const segments = [];
  let seg = { routeName: path[0].routeName, color: path[0].color, stops: [path[0].stopId] };
  for (let i = 1; i < path.length; i++) {
    if (path[i].routeName === seg.routeName) {
      seg.stops.push(path[i].stopId);
    } else {
      // Transfer — add last stop of previous route as transfer point
      segments.push(seg);
      seg = { routeName: path[i].routeName, color: path[i].color, stops: [seg.stops[seg.stops.length-1], path[i].stopId] };
    }
  }
  segments.push(seg);

  return { path, segments };
}

function buildTransitSteps(dataset, model, originId, destId, originStop, destStop, transitResult, waitMinutes) {
  const steps = [];
  const walkStart = originId === originStop.id ? null : dijkstra(model, originId, originStop.id, "walk");
  const walkEnd = destId === destStop.id ? null : dijkstra(model, destStop.id, destId, "walk");

  // Walk to first stop
  if (walkStart && walkStart.distance > 2) {
    steps.push({ type: "start", text: `步行 ${formatDistance(walkStart.distance)} 至 ${originStop.nameZh}`, distance: walkStart.distance });
  } else {
    steps.push({ type: "start", text: `从 ${originStop.nameZh} 出发` });
  }

  // Transit segments (each segment = one route, between transfers)
  transitResult.segments.forEach((seg, si) => {
    const boardStopName = dataset.busStops.find(s => s.id === seg.stops[0])?.nameZh || seg.stops[0];
    const alightStopName = dataset.busStops.find(s => s.id === seg.stops[seg.stops.length-1])?.nameZh || seg.stops[seg.stops.length-1];
    const stopCount = seg.stops.length - 1;
    if (si === 0) {
      steps.push({ type: "transit", text: `🚌 乘坐 ${seg.routeName}，${stopCount} 站至 ${alightStopName}`, distance: 0 });
    } else {
      steps.push({ type: "transfer", text: `🔄 在 ${boardStopName} 换乘 ${seg.routeName}，${stopCount} 站至 ${alightStopName}`, distance: 0 });
    }
  });

  // Walk to destination
  if (walkEnd && walkEnd.distance > 2) {
    const destLabel = model.nodes.get(destId)?.label || destId;
    steps.push({ type: "segment", text: `步行 ${formatDistance(walkEnd.distance)} 至 ${destLabel}`, distance: walkEnd.distance });
  }

  const destLabel = model.nodes.get(destId)?.label || destId;
  steps.push({ type: "end", text: `到达 ${destLabel}` });

  return steps;
}

// ============================================================
//  COMPUTE ROUTE (main entry)
// ============================================================

export function computeRoute(dataset, model, originId, destId, mode) {
  if (originId === destId) {
    return { mode, originId, destId, distance: 0, duration: 0, points: [], bounds: null,
      steps: [{ type: "end", text: "起终点相同，无需规划路线" }], note: "请选择不同的起点和终点" };
  }

  // Transit mode: try multi-line bus routing with transfers
  if (mode === "transit" && dataset.busRoutes.length > 0) {
    const originStop = findEntityStop(dataset, originId);
    const destStop = findEntityStop(dataset, destId);
    if (originStop && destStop) {
      const transitResult = findTransitPath(dataset, originStop.id, destStop.id);
      if (transitResult) {
        const walkStart = originId === originStop.id ? null : dijkstra(model, originId, originStop.id, "walk");
        const walkEnd = destId === destStop.id ? null : dijkstra(model, destStop.id, destId, "walk");
        const waitMinutes = scheduleAverageWait(dataset.busRoutes[0].schedule);

        // Build full coordinate path — follow road network between stops
        const walkStartPts = walkStart?.points || [];
        const walkEndPts = walkEnd?.points || [];
        const transitStopIds = transitResult.path.map(p => p.stopId);
        const roadSegments = traceBusRouteOnRoads(model, transitStopIds, dataset.busStops);
        const transitPts = [];
        roadSegments.forEach((seg, si) => {
          if (si === 0) {
            transitPts.push(...seg);
          } else {
            transitPts.push(...seg.slice(1)); // avoid duplicate at transfer point
          }
        });

        const allPts = [...walkStartPts];
        if (allPts.length && transitPts.length) transitPts.shift(); // avoid dup
        allPts.push(...transitPts);
        if (allPts.length && walkEndPts.length) walkEndPts.shift(); // avoid dup
        allPts.push(...walkEndPts);

        const busDist = sumPolylineDistance(transitPts);
        const walkDist = (walkStart?.distance || 0) + (walkEnd?.distance || 0);
        const busMinutes = busDist / 210;
        const totalMinutes = (walkStart?.duration || 0) + (walkEnd?.duration || 0) + waitMinutes + busMinutes;

        const bounds = allPts.length ? {
          minX: Math.min(...allPts.map(p => p.x)),
          maxX: Math.max(...allPts.map(p => p.x)),
          minZ: Math.min(...allPts.map(p => p.z)),
          maxZ: Math.max(...allPts.map(p => p.z))
        } : null;

        const steps = buildTransitSteps(dataset, model, originId, destId, originStop, destStop, transitResult, waitMinutes);

        const hasTransfer = transitResult.segments.length > 1;
        return {
          mode, originId, destId,
          distance: walkDist + busDist,
          duration: totalMinutes,
          points: allPts, bounds,
          steps,
          note: hasTransfer
            ? `含 ${transitResult.segments.length - 1} 次换乘 · 约 ${waitMinutes} 分钟候车时间`
            : `直达 · 约 ${waitMinutes} 分钟候车时间`,
          transitStops: transitResult.path.map(p => p.stopId),
          transfers: transitResult.segments.length > 1 ? transitResult.segments.length - 1 : 0
        };
      }
    }
  }

  // Fallback: drive / walk
  const fallbackMode = mode === "transit" ? "walk" : mode;
  const result = dijkstra(model, originId, destId, fallbackMode);
  if (!result) return null;
  if (mode === "transit") return { ...result, mode, note: "当前公交不可直达且无换乘方案，已自动提供步行方案" };
  return result;
}

// ============================================================
//  TRACE BUS ROUTE ALONG ROAD NETWORK
// ============================================================

export function traceBusRouteOnRoads(model, stopIds, busStops) {
  // Returns array of coordinate-arrays, one per inter-stop segment,
  // each following the road network via Dijkstra
  const segments = [];
  for (let i = 0; i < stopIds.length - 1; i++) {
    const fromId = stopIds[i];
    const toId = stopIds[i + 1];
    const fromStop = busStops.find(s => s.id === fromId);
    const toStop = busStops.find(s => s.id === toId);
    if (!fromStop || !toStop) continue;
    // Dijkstra through the road graph between stop IDs
    // (model has access edges connecting stops to nearest road nodes)
    const path = dijkstra(model, fromId, toId, 'walk');
    if (path && path.points.length >= 2) {
      segments.push(path.points);
    } else {
      // Fallback: straight line
      segments.push([{ x: fromStop.coord.x, z: fromStop.coord.z }, { x: toStop.coord.x, z: toStop.coord.z }]);
    }
  }
  return segments;
}

// ============================================================
//  PLACE OPTIONS / SEARCH ITEMS
// ============================================================

export function buildPlaceOptions(dataset) {
  const places = [
    ...dataset.locations.map(l => ({ id: l.id, label: l.nameZh, subtitle: l.type, coord: l.coord, type: "poi" })),
    ...dataset.busStops.map(s => ({ id: s.id, label: s.nameZh, subtitle: "BUS_STOP", coord: s.coord, type: "bus-stop" }))
  ];
  return places.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
}

function _centerFromRects(rects) {
  if (!rects || !rects.length) return null;
  const r = rects[0];
  return { x: (r.x1 + r.x2) / 2, z: (r.z1 + r.z2) / 2 };
}
function _centerFromBorder(border) {
  if (!border || !border.length) return { x: 0, z: 0 };
  let sx = 0, sz = 0;
  for (const p of border) { sx += p.x; sz += p.z; }
  return { x: sx / border.length, z: sz / border.length };
}

export function buildSearchItems(dataset) {
  const items = [
    ...dataset.locations.map(l => ({ id: l.id, label: l.nameZh, secondary: l.type, kind: "地标", coord: l.coord })),
    ...dataset.busStops.map(s => ({ id: s.id, label: s.nameZh, secondary: s.id, kind: "巴士站", coord: s.coord })),
    ...dataset.roads
      .map(r => ({ ...r, segments: (r.segments || []).filter(Boolean) }))
      .filter(r => r.segments.length > 0)
      .map(r => {
        const mid = r.segments[Math.floor(r.segments.length / 2)];
        const coord = (mid && mid.path && mid.path.length > 0)
          ? mid.path[Math.floor(mid.path.length / 2)] : { x: 0, z: 0 };
        const layer = mid?.elevationLayer || r.elevationLayer || "GROUND";
        const prefix = layer === "UNDERGROUND" ? "↓ " : layer === "ELEVATED" ? "↑ " : "";
        const defaultY = layer === "UNDERGROUND" ? 52 : layer === "ELEVATED" ? 76 : 64;
        return {
          id: r.id,
          label: prefix + r.nameZh,
          secondary: `${layer === "UNDERGROUND" ? "地下" : layer === "ELEVATED" ? "高架" : "地面"} · ${r.segments.length} 段`,
          kind: "道路",
          coord: { ...coord, y: Number(mid?.startY) || defaultY, elevationLayer: layer }
        };
      })
  ];

  // 建筑
  if (dataset.buildings) {
    for (const b of dataset.buildings) {
      const arrivalPolygons = [];
      if (Array.isArray(b.rects)) {
        b.rects.forEach(r => arrivalPolygons.push([
          { x: r.x1, z: r.z1 }, { x: r.x2, z: r.z1 },
          { x: r.x2, z: r.z2 }, { x: r.x1, z: r.z2 }
        ]));
      }
      if (Array.isArray(b.border) && b.border.length >= 3) {
        arrivalPolygons.push(b.border.map(p => ({ x: p.x, z: p.z })));
      }
      const coord = (b.labelX != null && b.labelZ != null)
        ? { x: b.labelX, z: b.labelZ }
        : _centerFromRects(b.rects) || _centerFromBorder(b.border);
      if (coord && b.name) {
        items.push({ id: b.id, label: b.name, secondary: b.places?.length ? `场所 ${b.places.length} 个` : "建筑", kind: "建筑", coord, arrivalPolygons });
      }
      // 场所
      if (b.places) {
        b.places.forEach((m, mi) => {
          if (m.name) {
            items.push({
              id: `place_${b.id}_${mi}`,
              label: m.name,
              secondary: b.name || "未知建筑",
              kind: "场所",
              coord: { x: m.x, z: m.z },
              arrivalPolygons
            });
          }
        });
      }
    }
  }

  // 城市
  if (dataset.city && dataset.city.nameZh) {
    const coord = (dataset.city.labelX != null && dataset.city.labelZ != null)
      ? { x: dataset.city.labelX, z: dataset.city.labelZ }
      : _centerFromBorder(dataset.city.border);
    items.push({ id: dataset.city.id, label: dataset.city.nameZh, secondary: "城市", kind: "区域", coord });
  }
  // 城区
  if (dataset.districts) {
    for (const d of dataset.districts) {
      if (!d.nameZh) continue;
      const coord = (d.labelX != null && d.labelZ != null)
        ? { x: d.labelX, z: d.labelZ }
        : _centerFromBorder(d.border);
      items.push({ id: d.id, label: d.nameZh, secondary: "城区", kind: "区域", coord });
    }
  }

  return items;
}

// ============================================================
//  导航图 & 路径规划
// ============================================================

/** 道路等级权重因子：等级越高权重越低，算法越优先选它（用于"高速优先"）。
 *  等级顺序：高速公路 > 快速公路 = 主要干线 > 一般道路 > 小巷 */
const ROAD_LEVEL_WEIGHT = {
  "HIGHWAY": 0.35,
  "EXPRESSWAY": 0.6,
  "STRATEGIC_ROUTE": 0.6,
  "REGULAR_ROAD": 1.0,
  "LANE": 1.4
};

/** 各等级道路的通行速度（用于"综合最优"按最短时间寻路）。 */
const ROAD_LEVEL_SPEED = {
  "HIGHWAY": 120,
  "EXPRESSWAY": 80,
  "STRATEGIC_ROUTE": 60,
  "REGULAR_ROAD": 40,
  "LANE": 20
};

/**
 * 构建导航图：道路节点 + 有向边 + 最近道路节点索引
 * 包含 buildings/places 的接入边
 */
export function buildNavGraph(dataset) {
  const nodes = new Map();   // id → { id, x, z }
  const edges = [];          // { from, to, distance, path[], roadLevel?, edgeId? }

  function nodeKey(x, z, layer) { return `n:${Number(x).toFixed(4)},${Number(z).toFixed(4)}:${layer}`; }
  function ensureNode(x, z, layer) {
    const key = nodeKey(x, z, layer);
    if (!nodes.has(key)) nodes.set(key, { id: key, x, z, elevationLayer: layer });
    return nodes.get(key);
  }

  // 道路段 → 有向边
  buildRoadPieces(dataset).forEach(piece => {
    const { road, seg } = piece;
    const layer = piece.elevationLayer || "GROUND";
    const startLayer = piece.startElevationLayer || layer;
    const endLayer = piece.endElevationLayer || layer;
    const from = ensureNode(piece.start.x, piece.start.z, startLayer);
    const to = ensureNode(piece.end.x, piece.end.z, endLayer);
    const base = { roadLevel: seg.level || "REGULAR_ROAD", distance: piece.distance,
      laneCount: seg.laneCount, roadWidth: seg.roadWidth,
      roadId: road.id, roadName: road.nameZh || road.name || road.id,
      elevationLayer: layer, startElevationLayer: startLayer, endElevationLayer: endLayer,
      crossLayer: !!piece.crossLayer, startY: piece.startY, endY: piece.endY,
      transitionMode: piece.transitionMode || "GENERAL",
      auxiliary: !!road.auxiliary || road.id === "MANUAL_CONNECTIONS",
      segmentId: seg.id, connectRoadId: piece.connectRoadId };
    edges.push({ ...base, from: from.id, to: to.id,
      path: piece.path.map(p => ({ x: p.x, z: p.z })) });
    if (seg.bidirectional) {
      edges.push({ ...base, from: to.id, to: from.id, path: reversePolyline(piece.path),
        startElevationLayer: endLayer, endElevationLayer: startLayer,
        startY: piece.endY, endY: piece.startY });
    }
  });

  const filteredEdges = edges.filter(e => e.from !== e.to);

  // 构建邻接表
  const adj = new Map();
  for (const e of filteredEdges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e);
  }

  // 最近道路节点快速查找
  function nearestRoadNode(coord) {
    let best = null, bestDist = Infinity;
    for (const [id, n] of nodes) {
      const d = distance2D(coord, n);
      if (d < bestDist) { bestDist = d; best = n; }
    }
    return { node: best, distance: bestDist };
  }

  return { nodes, edges: filteredEdges, adjacency: adj, nearestRoadNode };
}

/**
 * Dijkstra 最短路径（支持自定义边权重函数）
 * @param {Object} graph - buildNavGraph 返回的图
 * @param {Object} origin - { x, z }
 * @param {Object} dest - { x, z }
 * @param {string} strategy - "distance" | "highway"
 * @returns {{ points:[], edges:[], distance:number, originAccess:{node,dist}, destAccess:{node,dist} } | null}
 */
export function findNavPath(graph, origin, dest, strategy = "distance") {
  // 起终点投影到最近道路中心线，而不是吸附到最近节点。
  // 这样玩家位于长路段中间时，路线会先沿当前路段前进，不会直穿到下一个节点。
  const originProjection = nearestRoadProjections(graph, origin);
  const destProjection = nearestRoadProjections(graph, dest);
  if (!originProjection || !destProjection) return null;

  const startNodeId = "__NAV_VIRTUAL_START__";
  const destNodeId = "__NAV_VIRTUAL_DEST__";
  const adjacency = new Map();
  graph.adjacency.forEach((list, nodeId) => adjacency.set(nodeId, list.slice()));

  const startEdges = [];
  originProjection.candidates.forEach(candidate => {
    startEdges.push(sliceDirectedEdge(candidate.edge, candidate.t, 1,
      startNodeId, candidate.edge.to));
  });
  adjacency.set(startNodeId, startEdges);

  destProjection.candidates.forEach(candidate => {
    const list = adjacency.get(candidate.edge.from) || [];
    list.push(sliceDirectedEdge(candidate.edge, 0, candidate.t,
      candidate.edge.from, destNodeId));
    adjacency.set(candidate.edge.from, list);
  });

  // 起终点落在同一条有向道路片段时，允许直接沿该片段抵达投影终点。
  originProjection.candidates.forEach(startCandidate => {
    destProjection.candidates.forEach(endCandidate => {
      if (startCandidate.edge === endCandidate.edge && startCandidate.t <= endCandidate.t + 1e-9) {
        startEdges.push(sliceDirectedEdge(startCandidate.edge, startCandidate.t, endCandidate.t,
          startNodeId, destNodeId));
      }
    });
  });

  // Dijkstra — 最小堆优化 O((V+E)log V)
  const dists = new Map();
  const prev = new Map();
  const visited = new Set();
  const incoming = new Map();
  const stateNode = new Map();
  const heap = new MinHeap();
  const startState = `${startNodeId}|START`;
  dists.set(startState, 0);
  stateNode.set(startState, startNodeId);
  heap.push(startState, 0);
  let destinationState = null;

  while (heap.size() > 0) {
    const { id: stateKey } = heap.pop();
    if (visited.has(stateKey)) continue;
    visited.add(stateKey);
    const cur = stateNode.get(stateKey);
    if (cur === destNodeId) { destinationState = stateKey; break; }
    const curDist = dists.get(stateKey);
    const outgoing = adjacency.get(cur) || [];
    for (let edgeIndex = 0; edgeIndex < outgoing.length; edgeIndex++) {
      const e = outgoing[edgeIndex];
      const inEdge = incoming.get(stateKey);
      if (inEdge?.connectRoadId && e.roadId !== inEdge.connectRoadId && e.segmentId !== inEdge.connectRoadId) continue;
      const weight = edgeNavWeight(e, strategy);
      const nd = curDist + weight;
      const nextState = `${e.to}|${e.roadId || "road"}:${e.segmentId || edgeIndex}`;
      if (nd < (dists.get(nextState) ?? Infinity)) {
        dists.set(nextState, nd);
        stateNode.set(nextState, e.to);
        incoming.set(nextState, e);
        prev.set(nextState, { stateKey, edge: e });
        heap.push(nextState, nd);
      }
    }
  }

  if (!destinationState) return null;

  // 回溯路径
  const pathEdges = [];
  let cursor = destinationState;
  while (cursor !== startState) {
    const link = prev.get(cursor);
    if (!link) break;
    pathEdges.unshift(link.edge);
    cursor = link.stateKey;
  }

  // 拼接完整道路中心线；虚拟首尾边保留投影点，因此道路弯角不会丢失。
  const roadPoints = [];
  for (const e of pathEdges) {
    const rawPath = e.path || [];
    const ep = rawPath.map((point, index) => {
      const t = rawPath.length <= 1 ? 0 : index / (rawPath.length - 1);
      const startY = Number(e.startY), endY = Number(e.endY);
      return {
        ...point,
        roadLevel: e.roadLevel,
        laneCount: e.laneCount,
        roadWidth: e.roadWidth,
        y: Number.isFinite(startY) && Number.isFinite(endY) ? startY + (endY - startY) * t : undefined,
        elevationLayer: t >= 1 ? (e.endElevationLayer || e.elevationLayer || "GROUND")
          : (e.startElevationLayer || e.elevationLayer || "GROUND")
      };
    });
    if (ep.length) {
      if (roadPoints.length === 0) roadPoints.push(...ep);
      else roadPoints.push(...ep.slice(1));
    }
  }

  const points = [{ x: origin.x, y: origin.y, z: origin.z, elevationLayer: origin.elevationLayer }];
  const sameRoutePoint = (a, b) => distance2D(a, b) <= 1e-6
    && (a.elevationLayer || "GROUND") === (b.elevationLayer || "GROUND")
    && (!Number.isFinite(a.y) || !Number.isFinite(b.y) || Math.abs(a.y - b.y) <= 0.01);
  let roadStartIndex = 0;
  if (roadPoints.length) {
    if (!sameRoutePoint(points[0], roadPoints[0])) {
      points.push({ ...roadPoints[0] });
      roadStartIndex = 1;
    }
    for (let i = 1; i < roadPoints.length; i++) {
      if (!sameRoutePoint(points[points.length - 1], roadPoints[i])) points.push({ ...roadPoints[i] });
    }
  }
  const roadEndIndex = Math.max(roadStartIndex, points.length - 1);
  if (!sameRoutePoint(points[points.length - 1], dest)) {
    points.push({ x: dest.x, y: dest.y, z: dest.z, elevationLayer: dest.elevationLayer });
  }

  const totalDist = pathEdges.reduce((s, e) => s + e.distance, 0)
    + originProjection.distance + destProjection.distance;

  const originAccess = {
    node: { id: startNodeId, x: originProjection.point.x, z: originProjection.point.z },
    distance: originProjection.distance
  };
  const destAccess = {
    node: { id: destNodeId, x: destProjection.point.x, z: destProjection.point.z },
    distance: destProjection.distance
  };

  return {
    points,
    roadStartIndex,
    roadEndIndex,
    edges: pathEdges,
    distance: totalDist,
    originAccess,
    destAccess
  };
}

/** 返回坐标在最近有向道路片段上的投影；双向道路会保留两个方向候选。 */
function nearestRoadProjections(graph, coord) {
  let bestScore = Infinity;
  const projected = [];
  graph.edges.forEach(edge => {
    // 跨层连接是垂直换层通道，不应被当作玩家所在的普通道路来吸附。
    if (edge.crossLayer) return;
    const path = edge.path || [];
    if (path.length < 2) return;
    const a = path[0], b = path[path.length - 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-12) return;
    const t = Math.max(0, Math.min(1, ((coord.x - a.x) * dx + (coord.z - a.z) * dz) / lenSq));
    const point = { x: a.x + dx * t, z: a.z + dz * t };
    const ddx = coord.x - point.x, ddz = coord.z - point.z;
    const distSq = ddx * ddx + ddz * ddz;
    const projectedY = Number(edge.startY) + (Number(edge.endY) - Number(edge.startY)) * t;
    const vertical = Number.isFinite(coord.y) && Number.isFinite(projectedY)
      ? coord.y - projectedY : 0;
    const layerMismatch = coord.elevationLayer && edge.elevationLayer !== coord.elevationLayer;
    const score = layerMismatch ? Infinity : distSq + vertical * vertical * 2.25;
    if (score < bestScore) bestScore = score;
    projected.push({ edge, t, point, distSq, score });
  });
  if (!Number.isFinite(bestScore)) return null;
  const tolerance = Math.max(1e-8, bestScore * 1e-8);
  const candidates = projected.filter(item => item.score <= bestScore + tolerance);
  return { point: candidates[0].point, distance: Math.sqrt(candidates[0].distSq), candidates };
}

/** 从一条直线道路片段中截取有向子边。buildRoadPieces 已将曲线拆成逐段直线。 */
function sliceDirectedEdge(edge, fromT, toT, fromId, toId) {
  const path = edge.path || [];
  const a = path[0], b = path[path.length - 1];
  const pointAt = t => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const fraction = Math.max(0, toT - fromT);
  return {
    ...edge,
    from: fromId,
    to: toId,
    distance: edge.distance * fraction,
    path: [pointAt(fromT), pointAt(toT)],
    connectRoadId: toT >= 1 - 1e-9 ? edge.connectRoadId : null
  };
}

/**
 * 边权重：三套导航算法共用这一个入口
 *   fastest  综合最优：距离 ÷ 通行速度 → 预计时间最短
 *   highway  高速优先：距离 × 等级权重（等级越高权重越低）
 *   distance 最短距离：纯距离
 */
function edgeNavWeight(edge, strategy) {
  if (strategy === "fastest") {
    const speed = Number(edge.speed) > 0
      ? Number(edge.speed) : (ROAD_LEVEL_SPEED[edge.roadLevel] || 40);
    return edge.distance / speed;
  }
  if (strategy === "highway") {
    const factor = ROAD_LEVEL_WEIGHT[edge.roadLevel] || 1.0;
    return edge.distance * factor;
  }
  return edge.distance; // distance strategy
}

/**
 * 计算从建筑/场所到最近道路节点的接入点坐标
 * @param {Object} graph
 * @param {Object} coord - { x, z }
 * @returns {{ roadNode:{id,x,z}, accessDist:number, accessPath:[{x,z},{x,z}] }}
 */
export function getAccessInfo(graph, coord) {
  const { node, distance } = graph.nearestRoadNode(coord);
  return {
    roadNode: node,
    accessDist: distance,
    accessPath: node ? [coord, { x: node.x, z: node.z }] : []
  };
}

// ============================================================
//  FIT BOUNDS
// ============================================================

export function fitBounds(bounds, vw, vh, padding = 48) {
  if (!bounds) return { scale: 1, ox: 0, oy: 0 };
  const w = Math.max(bounds.maxX - bounds.minX, 1);
  const h = Math.max(bounds.maxZ - bounds.minZ, 1);
  const uw = Math.max(vw - padding * 2, 1);
  const uh = Math.max(vh - padding * 2, 1);
  const scale = Math.min(uw / w, uh / h);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  return { scale, ox: -cx * scale, oy: -cz * scale };
}

export { TRAFFIC_FACTOR, TRAFFIC_PROFILE, splitName, to2D, formatDistance, formatMinutes, distance2D, sumPolylineDistance };
