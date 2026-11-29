import { fitBounds, formatDistance, distance2D, to2D } from "./nav-geometry.js";

const SETTINGS_STORAGE_KEY = "pathTracing.uiSettings.v1";
const ELEVATION_LAYERS = ["UNDERGROUND", "GROUND", "ELEVATED", "TUNNEL", "RAMP"];
let currentUser = null;
let currentMapId = null;
const ELEVATION_LAYER_LABELS = { UNDERGROUND: "地下", GROUND: "地面", ELEVATED: "高架", TUNNEL: "隧道", RAMP: "匝道" };

const BUILDING_TYPES = [
  { value: "GENERAL", icon: "🏢", label: "普通建筑" },
  { value: "RESIDENTIAL", icon: "🏠", label: "住宅" },
  { value: "LODGING", icon: "🏨", label: "酒店／住宿" },
  { value: "MEDICAL", icon: "🏥", label: "医院／医疗" },
  { value: "EDUCATION", icon: "🏫", label: "学校／教育" },
  { value: "OFFICE", icon: "🏢", label: "办公建筑" },
  { value: "COMMERCIAL", icon: "🛍", label: "商场／商业" },
  { value: "DINING", icon: "🍴", label: "餐饮建筑" },
  { value: "GOVERNMENT", icon: "🏛", label: "政府／公共机构" },
  { value: "TRANSPORT", icon: "🚉", label: "交通场站" },
  { value: "CULTURE", icon: "🎭", label: "文化场馆" },
  { value: "SPORTS", icon: "🏟", label: "体育场馆" },
  { value: "SCENIC", icon: "🗼", label: "景区／地标" },
  { value: "INDUSTRIAL", icon: "🏭", label: "工业／仓储" },
  { value: "PARKING", icon: "🅿", label: "停车／能源" },
  { value: "RELIGIOUS", icon: "⛪", label: "宗教建筑" },
  { value: "OTHER", icon: "📍", label: "其他" }
];

const PLACE_TYPES = [
  { value: "GENERAL", icon: "📍", label: "普通场所" },
  { value: "RESTAURANT", icon: "🍴", label: "餐馆" },
  { value: "SHOP", icon: "🛍", label: "商店" },
  { value: "CAFE", icon: "☕", label: "咖啡／饮品" },
  { value: "LODGING", icon: "🛏", label: "住宿" },
  { value: "MEDICAL", icon: "🏥", label: "医疗场所" },
  { value: "EDUCATION", icon: "🏫", label: "教育场所" },
  { value: "OFFICE", icon: "🏢", label: "办公／机构" },
  { value: "GOV_SERVICE", icon: "🏛", label: "政务服务" },
  { value: "CULTURE", icon: "🎭", label: "文化场所" },
  { value: "ENTERTAINMENT", icon: "🎮", label: "娱乐场所" },
  { value: "SPORTS", icon: "🏟", label: "体育场所" },
  { value: "SCENIC", icon: "🗼", label: "景点" },
  { value: "SERVICE", icon: "ℹ", label: "服务点" },
  { value: "TOILET", icon: "🚻", label: "卫生间" },
  { value: "PARKING", icon: "🅿", label: "停车场" },
  { value: "TRANSIT", icon: "🚉", label: "交通站点" },
  { value: "ENTRANCE", icon: "🚪", label: "出入口" },
  { value: "OTHER", icon: "◻", label: "其他" }
];

const PLACE_TYPES_BY_BUILDING = {
  GENERAL: ["GENERAL","RESTAURANT","SHOP","CAFE","OFFICE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  RESIDENTIAL: ["GENERAL","SHOP","OFFICE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  LODGING: ["GENERAL","LODGING","RESTAURANT","CAFE","SHOP","ENTERTAINMENT","SPORTS","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  MEDICAL: ["GENERAL","MEDICAL","RESTAURANT","SHOP","CAFE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  EDUCATION: ["GENERAL","EDUCATION","RESTAURANT","SHOP","CAFE","OFFICE","CULTURE","SPORTS","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  OFFICE: ["GENERAL","OFFICE","RESTAURANT","SHOP","CAFE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  COMMERCIAL: ["GENERAL","RESTAURANT","SHOP","CAFE","ENTERTAINMENT","CULTURE","SPORTS","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  DINING: ["GENERAL","RESTAURANT","CAFE","SHOP","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  GOVERNMENT: ["GENERAL","GOV_SERVICE","OFFICE","RESTAURANT","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  TRANSPORT: ["GENERAL","TRANSIT","RESTAURANT","SHOP","CAFE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  CULTURE: ["GENERAL","CULTURE","RESTAURANT","SHOP","CAFE","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  SPORTS: ["GENERAL","SPORTS","RESTAURANT","SHOP","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  SCENIC: ["GENERAL","SCENIC","RESTAURANT","SHOP","CAFE","ENTERTAINMENT","SERVICE","TOILET","PARKING","TRANSIT","ENTRANCE","OTHER"],
  INDUSTRIAL: ["GENERAL","OFFICE","RESTAURANT","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  PARKING: ["GENERAL","PARKING","SHOP","SERVICE","TOILET","ENTRANCE","OTHER"],
  RELIGIOUS: ["GENERAL","CULTURE","SCENIC","SERVICE","TOILET","PARKING","ENTRANCE","OTHER"],
  OTHER: PLACE_TYPES.map(type => type.value)
};

function buildingTypeInfo(value) {
  return BUILDING_TYPES.find(type => type.value === value) || BUILDING_TYPES[0];
}

function placeTypeInfo(value) {
  return PLACE_TYPES.find(type => type.value === value) || PLACE_TYPES[0];
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}

function createEmptyDataset() {
  return {
    manifest: null, entries: [],
    city: null, district: null, districts: [],
    roads: [], locations: [], busStops: [], busRoutes: [], busRoute: null,
    railLines: [], railLine: null, operators: [], operator: null,
    buildings: [], bounds: null,
    stats: { fileCount: 0, roadCount: 0, roadSegmentCount: 0, locationCount: 0,
      busStopCount: 0, railSegmentCount: 0, loadMs: 0 }
  };
}

// ============================================================
//  第1区：全局状态对象
// ============================================================
const state = {
  dataset: null, routingModel: null,
  roads: [],
  activeRoadIndex: -1,
  currentRoadMeta: null,
  currentRoadSourcePath: "",
  roadLabelPos: null,
  roadLabelScreenBox: null,
  metaPopoverOpen: false,
  selectedIndex: -1,
  undoStack: [],
  mode: "create",
  toolbarSet: "road",
  elevationLayer: "GROUND",
  layers: { base: true, path: true, borders: true, labels: true },
  view: { ox: 0, oy: 0, scale: 1.2 },
  dragging: false, dragOrigin: { x: 0, y: 0 }, movedDuringDrag: false,
  dragMode: "",
  dragPointIndex: -1,
  mapWidth: 0, mapHeight: 0,
  history: [],
  connectAnchor: -1,
  apiBase: "",
  pullInFlight: false,
  districtPoints: [],
  districtName: "",
  savedDistricts: [],
  buildingPoints: [],
  savedBuildings: [],
  buildingCounter: 0,
  selectedNodeIndices: [],
  saveSlots: [],
  districtLabelBoxes: [],
  dragDistrictLabelIdx: -1,
  buildingLabelBoxes: [],
  dragBuildingLabelIdx: -1,
  dragMerchantBIdx: -1,
  dragMerchantMIdx: -1,
  editingMerchantBIdx: -1,
  editingMerchantMIdx: -1,
  mouseSX: 0, mouseSY: 0,
  _buildingSnapX: null, _buildingSnapZ: null,
  _closeHint: false,       // 首尾衔接吸附提示
  _connectIsGlobal: false,
  _districtSnapX: null, _districtSnapZ: null,
  nodes: [],
  connections: []
  ,settings: { showPlayerPosition: true }
  ,playerPosition: null
  ,playerPollInFlight: false
};

// ============================================================
//  第2区：DOM 引用
// ============================================================
const canvas = document.getElementById("mapCanvas");
const ctx = canvas.getContext("2d");
const mapWrap = document.querySelector(".map-wrap");

const pointListEl = document.getElementById("pointList");
const routeInfoEl = document.getElementById("routeInfo");
const roadListEl = document.getElementById("roadList");
const metaPopoverEl = document.getElementById("metaPopover");
const popRoadNameEl = document.getElementById("popRoadName");
const popRoadIdEl = document.getElementById("popRoadId");
const popRoadLevelEl = document.getElementById("popRoadLevel");
const popRoadDirectionEl = document.getElementById("popRoadDirection");
const popRoadSpeedEl = document.getElementById("popRoadSpeed");
const popRoadLanesEl = document.getElementById("popRoadLanes");
const popRoadWidthEl = document.getElementById("popRoadWidth");
const popRoadOneWayEl = document.getElementById("popRoadOneWay");
// 属性面板新增"匝道模式"一行后需要更多高度：固定高度会让单行道/标签字号被压住重叠，
// 这里统一放开面板高度并允许滚动（不改动任何现有 CSS 文件）。
(function ensureMetaPopoverRoom() {
  const style = document.createElement("style");
  style.textContent = "#metaPopover{height:auto !important;max-height:92vh;overflow-y:auto;}";
  document.head.appendChild(style);
})();
const popRoadOneWayDirectionEl = document.getElementById("popRoadOneWayDirection");
const popRoadOneWayDirectionRowEl = document.getElementById("popRoadOneWayDirectionRow");
const popRoadFontSizeEl = document.getElementById("popRoadFontSize");
// 弹出面板的收费元素必须与其它 popRoad* 一起在这里声明：
// 下面第 987 行附近的顶层监听会立即引用它们，声明放晚了就是 TDZ。
const popRoadTollRowEl = document.getElementById("popRoadTollRow");
const popRoadTollRateEl = document.getElementById("popRoadTollRate");
const popRoadTollSummaryEl = document.getElementById("popRoadTollSummary");
const coordTextEl = document.getElementById("coordText");
const zoomTextEl = document.getElementById("zoomText");
/** 编辑器构建标记：显示在缩放读数上，用来一眼确认当前页面跑的是哪个版本。 */
const EDITOR_BUILD = "b8";
const modeText2El = document.getElementById("modeText2");
const pointsChipEl = document.getElementById("pointsChip");
const lengthChipEl = document.getElementById("lengthChip");
const roadChipEl = document.getElementById("roadChip");
const modeChipEl = document.getElementById("modeChip");
const syncChipEl = document.getElementById("syncChip");
const metricPointsEl = document.getElementById("metricPoints");
const metricLengthEl = document.getElementById("metricLength");
const metricXEl = document.getElementById("metricX");
const metricZEl = document.getElementById("metricZ");
const metricRoadEl = document.getElementById("metricRoad");
const connectHintEl = document.getElementById("connectHint");
const connectHintTextEl = document.getElementById("connectHintText");
const roadMetaPanel = document.getElementById("roadMetaPanel");
const ctxMenuEl = document.getElementById("ctxMenu");
const createRoadBtnEl = document.getElementById("createRoadBtn");
const selectCountEl = document.getElementById("selectCount");
const districtEditPopup = document.getElementById("districtEditPopup");
const merchantEditPopup = document.getElementById("merchantEditPopup");
const nodeNotePopup = document.getElementById("nodeNotePopup");
const buildingEditPopup = document.getElementById("buildingEditPopup");
const buildingTypeSelect = document.getElementById("bepType");
const placeTypeSelect = document.getElementById("mepType");
const helpOverlay = document.getElementById("helpOverlay");
const helpContentEl = document.getElementById("helpContent");
const saveOverlay = document.getElementById("saveOverlay");
const saveModalBody = document.getElementById("saveModalBody");
const settingsOverlay = document.getElementById("settingsOverlay");
const showPlayerPositionSetting = document.getElementById("showPlayerPositionSetting");
// ---------- 首尾衔接碰撞检测阈值 ----------
// 屏幕像素距离，自动根据当前缩放比例转换为世界坐标距离
const BUILDING_CLOSE_PX = 20;
const DISTRICT_CLOSE_PX = 22;

buildingTypeSelect.innerHTML = BUILDING_TYPES.map(type =>
  `<option value="${type.value}">${type.icon} ${type.label}</option>`).join("");

function populatePlaceTypeSelect(buildingType, selectedType = "GENERAL") {
  const allowed = PLACE_TYPES_BY_BUILDING[buildingType] || PLACE_TYPES_BY_BUILDING.GENERAL;
  const options = PLACE_TYPES.filter(type => allowed.includes(type.value));
  if (selectedType && !options.some(type => type.value === selectedType)) {
    const existing = PLACE_TYPES.find(type => type.value === selectedType);
    if (existing) options.push(existing);
  }
  placeTypeSelect.innerHTML = options.map(type =>
    `<option value="${type.value}">${type.icon} ${type.label}</option>`).join("");
  placeTypeSelect.value = options.some(type => type.value === selectedType)
    ? selectedType : options[0]?.value || "GENERAL";
}

// ============================================================
//  第3区：道路数据访问层
// ============================================================
function ensureDefaultRoad() {
  const active = state.roads[state.activeRoadIndex];
  if (!active || roadElevationLayer(active) !== state.elevationLayer) {
    state.activeRoadIndex = state.roads.findIndex(road =>
      roadElevationLayer(road) === state.elevationLayer);
  }
}

function roadElevationLayer(road) {
  return ELEVATION_LAYERS.includes(road?.elevationLayer) ? road.elevationLayer : "GROUND";
}

function nodeElevationLayer(node) {
  return ELEVATION_LAYERS.includes(node?.elevationLayer) ? node.elevationLayer : "GROUND";
}

function isCurrentLayerRoad(road) {
  if (!road) return false;
  // 显示范围只看左侧"按 Y 值筛选"；右下角 planeY 只用于创建节点，不参与显示判断
  return matchesYFilter(road);
}

/** 左侧 Y 筛选：留空或 * → 全部高度；否则道路需有节点落在该 y 上。 */
function matchesYFilter(road) {
  const raw = (state.filterY === undefined || state.filterY === null) ? "" : String(state.filterY).trim();
  if (!raw || raw === "*") return true;
  const y = Math.round(Number(raw));
  if (!Number.isFinite(y)) return true;
  return roadHasPointAtY(road, y);
}

/** 道路是否包含指定 Y 值的节点。 */
function roadHasPointAtY(road, y) {
  const target = Math.round(Number(y));
  if (!Number.isFinite(target)) return true;
  return (road.pointIndices || []).some(i => {
    const n = state.nodes[i];
    return n && Math.round(Number(n.y)) === target;
  });
}

/** 左侧筛选：道路类型 与 Y 值 可同时设置，也可都留空。 */
/** 道路类型筛选：仅用于"变灰"提示，不参与显示/隐藏。 */
function matchesEditorFilters(road) {
  const wantType = (state.filterRoadType || "").trim();
  if (!wantType) return true;
  return String(road.roadType || "").trim() === wantType;
}

function isCrossLayerConnection(connection) {
  if (!connection) return false;
  const a = state.nodes[connection.a], b = state.nodes[connection.b];
  return !!connection.crossLayer || (a && b && nodeElevationLayer(a) !== nodeElevationLayer(b));
}

function isDraftConnection(connection) {
  return connection?.kind === "DRAFT";
}

function isLayerTransition(connection) {
  return connection?.kind === "LAYER_TRANSITION" || isCrossLayerConnection(connection);
}

function connectionTouchesLayer(connection, layer = state.elevationLayer) {
  const a = state.nodes[connection?.a], b = state.nodes[connection?.b];
  if (isCrossLayerConnection(connection)) {
    return (a && nodeElevationLayer(a) === layer) || (b && nodeElevationLayer(b) === layer);
  }
  return (connection?.elevationLayer || "GROUND") === layer;
}

function sanitizeElevationGraph() {
  state.roads.forEach(road => {
    const layer = roadElevationLayer(road);
    road.elevationLayer = layer;
    road.oneWay = road.oneWay === true;
    road.oneWayDirection = road.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD";
    // 允许一条道路跨图层：不再剔除与本路图层不同的节点。
    // 这是"一条高速同时有地上段与地下段、不必每次新建道路"的关键；
    // 各节点保留自己的图层，逐段图层由节点决定，导航据此在交界处识别图层变化。
    road.pointIndices = (road.pointIndices || []).filter(index => state.nodes[index]);
  });
  state.connections = (state.connections || []).filter(connection => {
    const a = state.nodes[connection.a], b = state.nodes[connection.b];
    if (!a || !b) return false;
    const fromLayer = nodeElevationLayer(a), toLayer = nodeElevationLayer(b);
    if (fromLayer !== toLayer) {
      // 跨层连接系统已移除：旧存档里的紫色 LAYER_TRANSITION 直接丢弃（按要求"消失"）；
      // 新建立的跨层连接只是普通连接（节点各自带图层），予以保留。
      if (connection.kind === "LAYER_TRANSITION" || connection.crossLayer === true) return false;
      connection.crossLayer = false;
      connection.elevationLayer = toLayer;
      return true;
    }
    if (!isDraftConnection(connection)) return false;
    connection.kind = "DRAFT";
    connection.crossLayer = false;
    connection.elevationLayer = fromLayer;
    delete connection.fromLayer;
    delete connection.toLayer;
    return true;
  });
  ensureDefaultRoad();
}

function getActiveRoad() {
  ensureDefaultRoad();
  return state.activeRoadIndex >= 0 ? state.roads[state.activeRoadIndex] : null;
}

function getActivePoints() {
  const road = getActiveRoad();
  if (!road) return [];
  return road.pointIndices.map(i => state.nodes[i]);
}

function createEmptyRoad() {
  return {
    name: "",
    roadId: generateUniqueRoadId(),
    pointIndices: [],
    sourcePath: "",
    labelPos: null,
    meta: null,
    closed: false,
    elevationLayer: state.elevationLayer,
    level: "REGULAR_ROAD",
    // 高速公路收费：tollRate = 元/10米（用户输入），tollFee = 按道路长度算出的合计（元）；
    // etcEnabled 为 ETC 预留开关，目前只存储、不参与计算。
    tollRate: 0,
    tollFee: 0,
    etcEnabled: true,
    direction: "RIGHT",
    speed: 50,
    lanes: 2,
    roadWidth: 6,
    oneWay: false,
    oneWayDirection: "FORWARD",
    visible: true,
    labelFontSize: 12
  };
}

function defaultRoadWidth(lanes) {
  return Math.max(0.5, (Number(lanes) || 1) * 3);
}

function effectiveRoadWidth(road) {
  const width = Number(road?.roadWidth);
  return Number.isFinite(width) && width > 0 ? width : defaultRoadWidth(road?.lanes);
}

/**
 * 连接段的视觉基准宽度：取标准双车道路宽。
 * 连接对象通常没有 roadWidth/lanes，旧实现会退化成 3（单车道级），
 * 乘以 0.72×缩放后在 0.65 以下被 max(1,…) 压成 1px 细线，看起来就像"不随缩放变化"。
 */
function connectionVisualWidth(conn) {
  return Math.max(defaultRoadWidth(1.4), effectiveRoadWidth(conn));
}

/**
 * 统一的缩放尺寸系数。
 * 当前编辑器里所有图元（道路/连接段线宽、节点圆圈与环、名称、轮廓、顶点、
 * 网格、吸附预览、箭头、玩家三角）一律固定为屏幕尺寸、不随缩放变化，
 * 因此恒返回 1。保留本函数与 zoomPx() 是为了以后要恢复"随缩放"时只改这一行。
 */
function zoomSizeScale() {
  return 1;
}

/** 把屏幕像素尺寸换算成"随统一缩放系数变化"的尺寸；所有图元共用它以保证比例一致。 */
function zoomPx(size) {
  return size * zoomSizeScale();
}

/** 道路名称字号：固定屏幕尺寸，不随缩放变化（默认值比节点/区域名称略大）。 */
function roadLabelFontPx(road) {
  return road && road.labelFontSize ? road.labelFontSize : 11;
}

function setRoadLanes(road, lanes) {
  const oldDefault = defaultRoadWidth(road.lanes);
  const widthWasDefault = !Number.isFinite(Number(road.roadWidth))
    || Math.abs(Number(road.roadWidth) - oldDefault) < 1e-6;
  road.lanes = Math.max(1, parseInt(lanes) || 1);
  if (widthWasDefault) road.roadWidth = defaultRoadWidth(road.lanes);
}

function isValidRoadName(value) {
  return String(value ?? "").split("|")[0].trim().length > 0;
}

function generateUniqueRoadId(prefix = "ROAD_NEW") {
  const used = new Set(state.roads.map(road => String(road.roadId || "").trim()).filter(Boolean));
  let number = 1, candidate;
  do candidate = `${prefix}_${String(number++).padStart(3, "0")}`; while (used.has(candidate));
  return candidate;
}

function isValidRoadId(value, road = null) {
  const id = String(value ?? "").trim();
  return id.length > 0 && !state.roads.some(other => other !== road && String(other.roadId || "").trim() === id);
}

function assignRoadId(road, value) {
  const nextId = String(value).trim();
  const previousId = road.roadId;
  if (nextId === previousId) return;
  road.roadId = nextId;
  state.connections.forEach(connection => {
    if (connection.fromRoadId === previousId) connection.fromRoadId = nextId;
    if (connection.toRoadId === previousId) connection.toRoadId = nextId;
  });
}

function requestRoadName() {
  // 优先用「创建道路」弹窗里填写的名称；只有弹窗未打开时才回退到浏览器输入框。
  const dialog = document.getElementById("createRoadDialog");
  const input = document.getElementById("createRoadName");
  let value;
  if (dialog && !dialog.hidden && input) {
    value = input.value;
  } else {
    value = prompt("请输入道路名称（必填）：", "");
  }
  if (value === null) return null;
  const name = value.trim();
  if (!isValidRoadName(name)) {
    showStatus("道路名称不能为空，请填写后再创建", "error");
    return null;
  }
  return name.includes("|") ? name : name + "|" + name;
}

function validateAllRoadNames() {
  const invalidIndex = state.roads.findIndex(road => !isValidRoadName(road.name));
  if (invalidIndex < 0) {
    const ids = new Set();
    const invalidIdIndex = state.roads.findIndex(road => {
      const id = String(road.roadId || "").trim();
      if (!id || ids.has(id)) return true;
      ids.add(id);
      return false;
    });
    if (invalidIdIndex < 0) return true;
    const invalidRoad = state.roads[invalidIdIndex];
    state.elevationLayer = roadElevationLayer(invalidRoad);
    state.activeRoadIndex = invalidIdIndex;
    syncElevationLayerButtons();
    refreshAll();
    roadIdInput.focus();
    showStatus("道路ID不能为空且必须唯一", "error");
    return false;
  }
  const invalidRoad = state.roads[invalidIndex];
  state.elevationLayer = roadElevationLayer(invalidRoad);
  state.activeRoadIndex = invalidIndex;
  syncElevationLayerButtons();
  refreshAll();
  roadNameInput.focus();
  showStatus("道路名称不能为空，请先填写道路名称", "error");
  return false;
}

function setActiveLabelPos(x, z) {
  const road = getActiveRoad(); if (!road) return;
  road.labelPos = { x, z };
}

function getActiveLabelPos() {
  const road = getActiveRoad();
  return road ? road.labelPos : null;
}

function getActiveSourcePath() {
  const road = getActiveRoad();
  return road ? (road.sourcePath || "") : "";
}

function setActiveSourcePath(path) {
  const road = getActiveRoad(); if (!road) return;
  road.sourcePath = path;
}

function isActiveRoadClosed() {
  const road = getActiveRoad();
  return road ? road.closed : false;
}

function setRoadClosed(road, closed) {
  if (!road) return false;
  const uniqueNodes = new Set(road.pointIndices || []);
  if (closed && uniqueNodes.size < 3) {
    showStatus("环线至少需要 3 个不同节点", "error");
    return false;
  }
  road.closed = !!closed;
  return true;
}

function cloneRoadMeta(meta) {
  return meta ? JSON.parse(JSON.stringify(meta)) : null;
}

function invalidateRoadMeta() {
  const road = getActiveRoad(); if (!road) return;
  road.meta = null;
}

function cloneLabelPos(pos) {
  return pos ? { x: pos.x, z: pos.z } : null;
}

// ============================================================
//  第4区：历史记录 & 撤销
// ============================================================
function pushHistory() {
  const snapshot = {
    nodes: state.nodes.map(n => n ? { ...n } : null),
    connections: state.connections.map(c => ({ ...c })),
    roads: state.roads.map(r => ({
      ...r,
      pointIndices: [...r.pointIndices],
      labelPos: r.labelPos ? { ...r.labelPos } : null,
      meta: r.meta ? JSON.parse(JSON.stringify(r.meta)) : null
    })),
    activeRoadIndex: state.activeRoadIndex,
    elevationLayer: state.elevationLayer,
    savedDistricts: state.savedDistricts.map(d => ({
      ...d, border: d.border.map(p => ({ ...p })), labelPos: d.labelPos ? { ...d.labelPos } : null
    })),
    savedBuildings: state.savedBuildings.map(b => ({
      ...b, border: b.border.map(p => ({ ...p })),
      rectangles: b.rectangles ? b.rectangles.map(r => ({ ...r })) : [],
      places: b.places ? b.places.map(place => ({ ...place, pos: { ...place.pos } })) : [],
      labelPos: b.labelPos ? { ...b.labelPos } : null
    })),
    buildingCounter: state.buildingCounter
  };
  state.undoStack.push(snapshot);
  if (state.undoStack.length > 200) state.undoStack.shift();
}

function undo() {
  if (state.undoStack.length === 0) return;
  const snapshot = state.undoStack.pop();
  state.nodes = snapshot.nodes;
  state.connections = snapshot.connections;
  state.roads = snapshot.roads;
  state.activeRoadIndex = snapshot.activeRoadIndex;
  state.elevationLayer = snapshot.elevationLayer || "GROUND";
  state.savedDistricts = snapshot.savedDistricts;
  state.savedBuildings = snapshot.savedBuildings;
  state.buildingCounter = snapshot.buildingCounter;
  state.selectedNodeIndices = [];
  state.connectAnchor = -1;
  state.districtPoints = [];
  state.buildingPoints = [];
  state._buildingSnapX = null; state._buildingSnapZ = null; state._closeHint = false;
  syncElevationLayerButtons();
  refreshAll();
}

// ============================================================
//  第5区：画布 & 坐标工具
// ============================================================
function resizeCanvas() {
  const rect = mapWrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = rect.width, h = rect.height;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  state.mapWidth = w;
  state.mapHeight = h;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
  draw();
}

function toScreen(x, z) {
  const cx = state.mapWidth / 2;
  const cy = state.mapHeight / 2;
  return {
    x: cx + (x * state.view.scale + state.view.ox),
    y: cy + z * state.view.scale + state.view.oy
  };
}

function toWorld(sx, sy) {
  const cx = state.mapWidth / 2;
  const cy = state.mapHeight / 2;
  return {
    x: (sx - cx - state.view.ox) / state.view.scale,
    z: (sy - cy - state.view.oy) / state.view.scale
  };
}

function setViewport(bounds, padding) {
  if (!bounds) return;
  const fit = fitBounds(bounds, state.mapWidth, state.mapHeight, padding || 48);
  const scale = Math.max(0.5, Math.min(128, fit.scale));
  state.view.scale = scale;
  if (scale === fit.scale) {
    state.view.ox = fit.ox;
    state.view.oy = fit.oy;
  } else {
    // fitBounds 是按未夹紧的 scale 计算 ox/oy 的（ox = -中心 · scale）。
    // 夹紧一旦生效，必须用同一中心按新比例重算，否则整个视图会被平移
    // (fit.scale - scale) · 中心 像素，极端情况下整块跑出屏幕（表现为“定位没反应”）。
    const ratio = scale / fit.scale;
    state.view.ox = fit.ox * ratio;
    state.view.oy = fit.oy * ratio;
  }
}

function totalLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += distance2D(points[i - 1], points[i]);
  }
  return len;
}

function fitPathPoints() {
  const pts = getActivePoints();
  if (pts.length === 0) return;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  pts.forEach(p => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  });
  setViewport({ minX, maxX, minZ, maxZ }, 48);
  draw();
}

// ============================================================
//  第6区：UI 刷新函数
// ============================================================
function getCurrentRoadDisplayName() {
  const road = getActiveRoad();
  if (!road) return "无道路";
  return (road.name || "").split("|")[0] || "未命名道路";
}

function refreshChips() {
  const pts = getActivePoints();
  const len = totalLength(pts);
  pointsChipEl.textContent = pts.length + " 个路径点";
  lengthChipEl.textContent = formatDistance(len);
  roadChipEl.textContent = "道路: " + getCurrentRoadDisplayName();
  metricPointsEl.textContent = pts.length;
  metricLengthEl.textContent = formatDistance(len);
  let minX = "-", maxX = "-", minZ = "-", maxZ = "-";
  if (pts.length > 0) {
    minX = Math.min(...pts.map(p => p.x)).toFixed(1);
    maxX = Math.max(...pts.map(p => p.x)).toFixed(1);
    minZ = Math.min(...pts.map(p => p.z)).toFixed(1);
    maxZ = Math.max(...pts.map(p => p.z)).toFixed(1);
  }
  metricXEl.textContent = minX + " / " + maxX;
  metricZEl.textContent = minZ + " / " + maxZ;
  metricRoadEl.textContent = getCurrentRoadDisplayName();
  // 这里要显示的是世界坐标，必须换算；直接打印 mouseSX/mouseSY 会显示屏幕像素值。
  const mouseWorld = toWorld(state.mouseSX, state.mouseSY);
  coordTextEl.textContent = "MC 坐标: (" + mouseWorld.x.toFixed(1) + ", " + mouseWorld.z.toFixed(1) + ")";
  zoomTextEl.textContent = "缩放: " + state.view.scale.toFixed(2) + "x · " + EDITOR_BUILD
    + (window.__pmcAssetStale ? " · 有新版本，请 Ctrl+F5" : "");
}

function renderRoadList() {
  roadListEl.innerHTML = state.roads.map((r, i) => ({ r, i }))
    .filter(({ r }) => isCurrentLayerRoad(r)).map(({ r, i }) => {
    const displayName = (r.name || "").split("|")[0] || "未命名";
    return `<div class="road-row" data-idx="${i}">
      <input type="checkbox" class="road-vis-toggle" ${r.visible ? "checked" : ""} data-idx="${i}" title="显示/隐藏">
      <span class="rname${r.visible ? "" : " dimmed"}">${escapeHtml(displayName)}</span>
      <span class="rcount${r.visible ? "" : " dimmed"}">${r.pointIndices.length}点</span>
      <button class="rl-locate" data-idx="${i}">📍</button>
    </div>`;
  }).join("");

  roadListEl.querySelectorAll(".road-row").forEach(row => {
    row.addEventListener("click", e => {
      if (e.target.classList.contains("rl-locate")) {
        const idx = parseInt(e.target.dataset.idx);
        locateRoad(idx);
      } else if (e.target.classList.contains("road-vis-toggle")) {
        const idx = parseInt(e.target.dataset.idx);
        state.roads[idx].visible = e.target.checked;
        draw();
        // 刷新列表以更新名称/点数的灰色样式
        renderRoadList();
      } else {
        const idx = parseInt(row.dataset.idx);
        switchToRoad(idx);
      }
    });
  });
}

function setElevationLayer(layer) {
  if (!ELEVATION_LAYERS.includes(layer) || layer === state.elevationLayer) return;
  state.elevationLayer = layer;
  state.selectedIndex = -1;
  // 跨层创建 / 跨层融合需要"跨图层累积选择"，所以这里**不再清空** selectedNodeIndices：
  // 否则"在 A 层选一个点 → 切到 B 层再选一个点"永远凑不满两个点，右侧入口也不会出现。
  // 异层节点的选中圈本来就不受图层限制（绘制时对所有选中节点统一画圈），所以看得见。
  const keptSelection = state.selectedNodeIndices.length;
  if (state.mode !== "connect" || !state.nodes[state.connectAnchor]) state.connectAnchor = -1;
  hideMetaPopover();
  ensureDefaultRoad();
  syncElevationLayerButtons();
  updateConnectHint();
  showStatus("已切换到" + ELEVATION_LAYER_LABELS[layer] + "图层"
    + (keptSelection > 0 ? "（已保留已选 " + keptSelection + " 个点，可继续跨层选择）" : ""), "success");
  refreshAll();
}

function syncElevationLayerButtons() {
  document.querySelectorAll("[data-elevation-layer]").forEach(button =>
    button.classList.toggle("active", button.dataset.elevationLayer === state.elevationLayer));
}

document.querySelectorAll("[data-elevation-layer]").forEach(button => {
  button.addEventListener("click", () => setElevationLayer(button.dataset.elevationLayer));
});

function renderPointList() {
  const pts = getActivePoints();
  const road = getActiveRoad();
  if (!road) { pointListEl.innerHTML = '<p class="hint">请先创建道路</p>'; return; }
  pointListEl.innerHTML = pts.map((p, i) => {
    const idx = road.pointIndices[i];
    const sel = state.selectedIndex === idx ? " selected" : "";
    return `<div class="point-row${sel}" data-idx="${i}">
      <span class="idx">${i + 1}</span>
      <span class="coords">(${p.x.toFixed(1)}, ${p.z.toFixed(1)})</span>
      <button class="up" data-idx="${i}">选择</button>
      <button data-idx="${i}">删除</button>
    </div>`;
  }).join("");

  pointListEl.querySelectorAll("button.up").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const i = parseInt(btn.dataset.idx);
      const r = getActiveRoad();
      if (!r) return;
      state.selectedIndex = r.pointIndices[i];
      refreshAll();
    });
  });
  pointListEl.querySelectorAll("button:not(.up)").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const i = parseInt(btn.dataset.idx);
      deletePointByLocalIndex(i);
    });
  });
  pointListEl.querySelectorAll(".point-row").forEach(row => {
    row.addEventListener("click", () => {
      const i = parseInt(row.dataset.idx);
      const r = getActiveRoad();
      if (!r) return;
      state.selectedIndex = r.pointIndices[i];
      updateRouteInfo();
      draw();
    });
  });
}

function deletePointByLocalIndex(i) {
  pushHistory();
  const road = getActiveRoad();
  if (!road) return;
  const nodeIdx = road.pointIndices[i];
  road.pointIndices.splice(i, 1);
  if (road.closed && road.pointIndices.length < 3) road.closed = false;
  state.connections = state.connections.filter(c =>
    !connectionTouchesLayer(c)
      || (c.a !== nodeIdx && c.b !== nodeIdx));
  if (state.selectedIndex === nodeIdx) state.selectedIndex = -1;
  // 清理空道路
  state.roads = state.roads.filter(r => r.pointIndices.length >= 2);
  if (state.activeRoadIndex >= state.roads.length) state.activeRoadIndex = state.roads.length > 0 ? 0 : -1;
  refreshAll();
}

function updateRouteInfo() {
  if (state.selectedIndex < 0) {
    routeInfoEl.textContent = "点击一个点（列表或地图）查看该点相邻路段信息。";
    return;
  }
  const idx = state.selectedIndex;
  const p = state.nodes[idx];
  if (!p) { routeInfoEl.textContent = "未找到节点信息。"; return; }
  const conns = state.connections.filter(c =>
    connectionTouchesLayer(c)
      && (c.a === idx || c.b === idx));
  let html = `<strong>节点 N${idx + 1}</strong> (${p.x.toFixed(1)}, ${p.z.toFixed(1)})<br>`;
  html += `Y 高度: ${p.y != null ? p.y : 64}<br>`;
  html += `相邻连线: ${conns.length} 条<br>`;
  const owners = findNodeRoadOwner(idx);
  html += `所属道路: ${escapeHtml(formatRoadOwner(owners))}<br>`;
  if (p.note) html += `备注: ${escapeHtml(p.note)}`;
  routeInfoEl.innerHTML = html;
}

function updateSelectUI() {
  const cnt = state.selectedNodeIndices.length;
  createRoadBtnEl.style.display = cnt >= 2 ? "flex" : "none";
  selectCountEl.textContent = "已选 " + cnt + " 个点";
}

function syncActiveRoadInputs() {
  const road = getActiveRoad();
  roadNameInput.value = road?.name || "";
  roadIdInput.value = road?.roadId || "";
  roadLevelSel.value = road?.level || "REGULAR_ROAD";
  roadDirectionSel.value = road?.direction || "RIGHT";
  roadSpeedInput.value = road?.speed || 50;
  roadLanesInput.value = road?.lanes || 2;
  roadWidthInput.value = road ? effectiveRoadWidth(road) : 6;
  roadOneWayInput.checked = !!road?.oneWay;
  roadOneWayDirectionSelect.value = road?.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD";
  syncOneWayDirectionControls(road);
  syncSideTollField();
}

// ---- 高速公路收费 ----
// 收费只对“高速公路”计算；长度沿用面板与 chips 上显示的道路长度口径（totalLength），
// 保证玩家看到的“长度”和“合计”是同一个数，不会出现两套长度。

function activeRoadLengthMeters() {
  const pts = getActivePoints();
  return pts.length >= 2 ? totalLength(pts) : 0;
}

/**
 * 按“每 10 米多少钱”算出合计，并写回 road.tollFee。
 * 非高速公路一律记 0：等级切回去之后，旧的合计不会残留进存档。
 */
function syncTollTotal(road) {
  const lengthMeters = activeRoadLengthMeters();
  const rate = Math.max(0, Number(road?.tollRate) || 0);
  const isHighway = road?.level === "HIGHWAY";
  const total = isHighway && rate > 0 && lengthMeters > 0 ? (lengthMeters / 10) * rate : 0;
  if (road) road.tollFee = Math.round(total * 100) / 100;
  return { lengthMeters, rate, total };
}

function tollSummaryHtml(lengthMeters, rate, total) {
  // 长度复用 formatDistance，和面板上方 chip 上的“长度”显示完全一致，不会出现两种格式。
  // 同时把单价写出来，方便直接核对"每 10 米多少钱 × 多少个 10 米 = 合计"。
  const tens = Math.max(0, lengthMeters / 10);
  return "路段长度 " + formatDistance(lengthMeters)
    + " · 每 10 米 <strong>¥" + rate.toFixed(2) + "</strong>"
    + " · 合计 <strong>¥" + total.toFixed(2) + "</strong>"
    + "（" + tens.toFixed(1) + " × 10 米）";
}

/** 侧栏收费行：等级为高速公路才出现（流内元素，出现时下方内容整体下移一行）。 */
function syncSideTollField() {
  // 元素缺失时只跳过自身。本文件末尾的 init() 是最后一条顶层语句，
  // 一旦有顶层语句抛错，登录 / 渲染等全部初始化都不会再执行。
  if (!roadTollField || !roadTollRateInput || !roadTollSummaryEl) return;
  const road = getActiveRoad();
  const show = road?.level === "HIGHWAY";
  roadTollField.style.display = show ? "" : "none";
  if (!show) return;
  const { lengthMeters, rate, total } = syncTollTotal(road);
  // 正在输入时不要回写，避免光标跳动
  if (document.activeElement !== roadTollRateInput) {
    roadTollRateInput.value = Number(road.tollRate) || 0;
  }
  roadTollSummaryEl.innerHTML = tollSummaryHtml(lengthMeters, rate, total);
}

/** 弹出面板里的同一行。 */
function syncPopoverTollField() {
  if (!popRoadTollRowEl || !popRoadTollRateEl || !popRoadTollSummaryEl) return;
  const road = getActiveRoad();
  const show = road?.level === "HIGHWAY";
  popRoadTollRowEl.style.display = show ? "" : "none";
  if (!show) return;
  const { lengthMeters, rate, total } = syncTollTotal(road);
  if (document.activeElement !== popRoadTollRateEl) {
    popRoadTollRateEl.value = Number(road.tollRate) || 0;
  }
  popRoadTollSummaryEl.innerHTML = tollSummaryHtml(lengthMeters, rate, total);
}

function roadEndpointText(road, nodeIndex) {
  const node = state.nodes[nodeIndex];
  if (!node) return `N${nodeIndex + 1}`;
  return `N${nodeIndex + 1}（${Number(node.x).toFixed(1)}, ${Number(node.z).toFixed(1)}）`;
}

function updateOneWayDirectionOptions(select, road) {
  if (!select || !road || road.pointIndices.length < 2) return;
  const first = road.pointIndices[0], last = road.pointIndices[road.pointIndices.length - 1];
  select.options[0].textContent = `${roadEndpointText(road, first)} → ${roadEndpointText(road, last)}`;
  select.options[1].textContent = `${roadEndpointText(road, last)} → ${roadEndpointText(road, first)}`;
}

function syncOneWayDirectionControls(road = getActiveRoad()) {
  const enabled = !!road?.oneWay;
  roadOneWayDirectionField.style.display = enabled ? "block" : "none";
  popRoadOneWayDirectionRowEl.style.display = enabled ? "flex" : "none";
  updateOneWayDirectionOptions(roadOneWayDirectionSelect, road);
  updateOneWayDirectionOptions(popRoadOneWayDirectionEl, road);
}

function pruneGraphReferences() {
  const roadsById = new Map(state.roads.map(road => [road.roadId, road]));
  state.connections = state.connections.filter(connection => {
    const a = state.nodes[connection.a], b = state.nodes[connection.b];
    if (!a || !b || connection.a === connection.b) return false;
    if (isDraftConnection(connection)) {
      return roadOwnersForNode(connection.a).length === 0 && roadOwnersForNode(connection.b).length === 0;
    }
    if (!isLayerTransition(connection)) return false;
    const fromRoad = roadsById.get(connection.fromRoadId);
    const toRoad = roadsById.get(connection.toRoadId);
    return !!fromRoad && !!toRoad
      && isRoadEndpoint(fromRoad, connection.a)
      && isRoadEndpoint(toRoad, connection.b)
      && nodeElevationLayer(a) !== nodeElevationLayer(b);
  });
}

function refreshAll() {
  pruneGraphReferences();
  syncActiveRoadInputs();
  refreshChips();
  renderPointList();
  renderRoadList();
  updateRouteInfo();
  updateSelectUI();
  draw();
}

// ============================================================
//  第7区：元信息弹窗
// ============================================================
function hideMetaPopover() {
  metaPopoverEl.style.display = "none";
  state.metaPopoverOpen = false;
}

function showMetaPopoverNearRoadLabel() {
  const road = getActiveRoad();
  if (!road) return;
  popRoadNameEl.value = road.name || "";
  popRoadIdEl.value = road.roadId || "";
  popRoadLevelEl.value = road.level || "REGULAR_ROAD";
  popRoadDirectionEl.value = road.direction || "RIGHT";
  popRoadSpeedEl.value = road.speed || 50;
  popRoadLanesEl.value = road.lanes || 2;
  popRoadWidthEl.value = effectiveRoadWidth(road);
  popRoadOneWayEl.checked = !!road.oneWay;
  popRoadOneWayDirectionEl.value = road.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD";
  syncOneWayDirectionControls(road);
  popRoadFontSizeEl.value = road.labelFontSize || 12;
  syncPopoverTollField();
  // 打开元信息弹窗时必须刷新只读信息表；否则新建道路的展示区会全部停在 "-"
  renderMetaSummary(road);
  metaPopoverEl.style.display = "block";
  metaPopoverEl.style.left = "auto";
  metaPopoverEl.style.right = "16px";
  metaPopoverEl.style.top = "35%";
  state.metaPopoverOpen = true;
}

function applyMetaPopoverToInputs() {
  const road = getActiveRoad();
  if (isValidRoadName(popRoadNameEl.value)) road.name = popRoadNameEl.value;
  if (isValidRoadId(popRoadIdEl.value, road)) assignRoadId(road, popRoadIdEl.value);
  road.level = popRoadLevelEl.value;
  road.tollRate = Math.max(0, Number(popRoadTollRateEl.value) || 0);
  road.direction = popRoadDirectionEl.value;
  road.speed = parseInt(popRoadSpeedEl.value) || 50;
  setRoadLanes(road, popRoadLanesEl.value);
  const roadWidth = Number(popRoadWidthEl.value);
  if (Number.isFinite(roadWidth) && roadWidth > 0) road.roadWidth = roadWidth;
  road.oneWay = popRoadOneWayEl.checked;
  road.oneWayDirection = popRoadOneWayDirectionEl.value === "REVERSE" ? "REVERSE" : "FORWARD";
  road.labelFontSize = parseInt(popRoadFontSizeEl.value) || 12;
  document.getElementById("roadName").value = road.name;
  document.getElementById("roadId").value = road.roadId;
  document.getElementById("roadLevel").value = road.level;
  document.getElementById("roadDirection").value = road.direction;
  document.getElementById("roadSpeed").value = road.speed;
  document.getElementById("roadLanes").value = road.lanes;
  document.getElementById("roadWidth").value = effectiveRoadWidth(road);
  roadOneWayInput.checked = road.oneWay;
  roadOneWayDirectionSelect.value = road.oneWayDirection;
  syncOneWayDirectionControls(road);
  syncPopoverTollField();
  refreshAll();
}

metaPopoverEl.addEventListener("mousedown", e => e.stopPropagation());
metaPopoverEl.addEventListener("click", e => e.stopPropagation());
popRoadNameEl.addEventListener("input", applyMetaPopoverToInputs);
popRoadNameEl.addEventListener("blur", () => {
  const road = getActiveRoad();
  if (!road || isValidRoadName(popRoadNameEl.value)) return;
  popRoadNameEl.value = road.name;
  showStatus("道路名称不能为空", "error");
});
popRoadIdEl.addEventListener("input", applyMetaPopoverToInputs);
popRoadIdEl.addEventListener("blur", () => {
  const road = getActiveRoad();
  if (!road || isValidRoadId(popRoadIdEl.value, road)) return;
  popRoadIdEl.value = road.roadId;
  showStatus("道路ID不能为空且不能重复", "error");
});
popRoadLevelEl.addEventListener("change", applyMetaPopoverToInputs);
popRoadDirectionEl.addEventListener("change", applyMetaPopoverToInputs);
popRoadSpeedEl.addEventListener("input", applyMetaPopoverToInputs);
popRoadLanesEl.addEventListener("input", applyMetaPopoverToInputs);
popRoadWidthEl.addEventListener("input", applyMetaPopoverToInputs);
popRoadOneWayEl.addEventListener("change", applyMetaPopoverToInputs);
popRoadOneWayDirectionEl.addEventListener("change", applyMetaPopoverToInputs);
popRoadFontSizeEl.addEventListener("input", applyMetaPopoverToInputs);
// 元素缺失时只跳过这一条绑定并留下明确日志，绝不能让顶层抛错——
// 那会中断模块剩下的全部初始化（包括登录按钮的事件绑定）。
if (popRoadTollRateEl) {
  popRoadTollRateEl.addEventListener("input", applyMetaPopoverToInputs);
} else {
  console.error("[PMC] 页面缺少 #popRoadTollRate（HTML 与 JS 版本可能不一致），弹出面板的高速费输入已停用");
}

document.addEventListener("mousedown", e => {
  if (state.metaPopoverOpen && !metaPopoverEl.contains(e.target)) {
    hideMetaPopover();
  }
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && state.metaPopoverOpen) {
    hideMetaPopover();
  }
});

// ============================================================
//  第8区：底图绘制
// ============================================================
function drawDemoBorder(border, fill, stroke, lw) {
  if (!border || border.length < 3) return;
  ctx.beginPath();
  const p0 = toScreen(border[0].x, border[0].z);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < border.length; i++) {
    const p = toScreen(border[i].x, border[i].z);
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = (lw || 1) * zoomSizeScale(); ctx.stroke(); }
}

function drawBaseMap() {
  const ds = state.dataset;
  if (!ds) return;

  // 细网格（16 格间距，Minecraft sub-chunk 对齐）
  const fineStep = 16;
  const worldTL = toWorld(0, 0);
  const worldBR = toWorld(state.mapWidth, state.mapHeight);
  const fMinX = Math.floor(Math.min(worldTL.x, worldBR.x) / fineStep) * fineStep;
  const fMaxX = Math.ceil(Math.max(worldTL.x, worldBR.x) / fineStep) * fineStep;
  const fMinZ = Math.floor(Math.min(worldTL.z, worldBR.z) / fineStep) * fineStep;
  const fMaxZ = Math.ceil(Math.max(worldTL.z, worldBR.z) / fineStep) * fineStep;
  ctx.strokeStyle = "rgba(160, 175, 200, 0.10)";
  ctx.lineWidth = zoomPx(1);
  for (let x = fMinX; x <= fMaxX; x += fineStep) {
    const a = toScreen(x, fMinZ), b = toScreen(x, fMaxZ);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let z = fMinZ; z <= fMaxZ; z += fineStep) {
    const a = toScreen(fMinX, z), b = toScreen(fMaxX, z);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  // 主网格（128 格间距，Minecraft 区块对齐，加深突出）
  const mainStep = 128;
  const mMinX = Math.floor(Math.min(worldTL.x, worldBR.x) / mainStep) * mainStep;
  const mMaxX = Math.ceil(Math.max(worldTL.x, worldBR.x) / mainStep) * mainStep;
  const mMinZ = Math.floor(Math.min(worldTL.z, worldBR.z) / mainStep) * mainStep;
  const mMaxZ = Math.ceil(Math.max(worldTL.z, worldBR.z) / mainStep) * mainStep;
  ctx.strokeStyle = "rgba(120, 140, 170, 0.25)";
  ctx.lineWidth = zoomPx(1.4);
  for (let x = mMinX; x <= mMaxX; x += mainStep) {
    const a = toScreen(x, mMinZ), b = toScreen(x, mMaxZ);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let z = mMinZ; z <= mMaxZ; z += mainStep) {
    const a = toScreen(mMinX, z), b = toScreen(mMaxX, z);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  // 城市/区域边界
  if (state.layers.borders) {
    if (ds.city) drawDemoBorder(ds.city.border, "rgba(47,125,246,0.03)", "rgba(47,125,246,0.35)", 2);
    if (ds.district) drawDemoBorder(ds.district.border, "rgba(0,188,212,0.03)", "rgba(0,188,212,0.3)", 1.5);
  }

  // 工作区底图道路（如果后续由模组数据源提供）
  if (ds.roads && ds.roads.length > 0) {
    ds.roads.forEach(road => {
      road.segments.forEach(seg => {
        ctx.beginPath();
        const p0 = toScreen(seg.start.x, seg.start.z);
        ctx.moveTo(p0.x, p0.y);
        seg.path.forEach(pt => {
          const sp = toScreen(pt.x, pt.z);
          ctx.lineTo(sp.x, sp.y);
        });
        ctx.strokeStyle = "rgba(180,190,210,0.35)";
        ctx.lineWidth = zoomPx(2);
        ctx.stroke();
      });
    });
  }

  // 公交线路
  if (ds.busRoutes && ds.busRoutes.length > 0) {
    ds.busRoutes.forEach(br => {
      br.allDirections.slice(0, 1).forEach(direction => {
        ctx.beginPath();
        ctx.strokeStyle = "rgba(255,142,60,0.2)";
        ctx.lineWidth = zoomPx(1.5);
        ctx.setLineDash([8, 6]);
        let first = true;
        direction.forEach(stopId => {
          const stop = ds.busStops.find(s => s.id === stopId);
          if (stop) {
            const sp = toScreen(stop.coord.x, stop.coord.z);
            if (first) { ctx.moveTo(sp.x, sp.y); first = false; }
            else ctx.lineTo(sp.x, sp.y);
          }
        });
        ctx.stroke();
        ctx.setLineDash([]);
      });
    });
  }

  // POI 位置
  if (ds.locations && ds.locations.length > 0) {
    ds.locations.forEach(loc => {
      const sp = toScreen(loc.coord.x, loc.coord.z);
      ctx.fillStyle = "rgba(42,182,115,0.4)";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(4), 0, Math.PI * 2); ctx.fill();
    });
  }

  // 公交站点
  if (ds.busStops && ds.busStops.length > 0) {
    ds.busStops.forEach(stop => {
      const sp = toScreen(stop.coord.x, stop.coord.z);
      ctx.fillStyle = "rgba(244,179,33,0.5)";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(5), 0, Math.PI * 2); ctx.fill();
    });
  }

  // 建筑创建的 EDA 辅助线 + 首尾衔接预览
  if (state.toolbarSet === "building" && state.mode === "building-create" && state.buildingPoints.length > 0) {
    const lp = state.buildingPoints[state.buildingPoints.length - 1];
    const wp = toWorld(state.mouseSX, state.mouseSY);

    // 首尾衔接预览：鼠标靠近首点时，绘制闭合预览线
    if (state._closeHint && state.buildingPoints.length >= 2) {
      const first = state.buildingPoints[0];
      const lsp = toScreen(lp.x, lp.z);
      const fsp = toScreen(first.x, first.z);
      // 闭合虚线
      ctx.strokeStyle = "rgba(42,182,115,0.6)";
      ctx.lineWidth = zoomPx(2);
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(lsp.x, lsp.y); ctx.lineTo(fsp.x, fsp.y); ctx.stroke();
      ctx.setLineDash([]);
      // 闭合圆圈标记
      ctx.fillStyle = "rgba(42,182,115,0.15)";
      ctx.beginPath(); ctx.arc(fsp.x, fsp.y, zoomPx(10), 0, Math.PI * 2); ctx.fill();
      return;
    }

    let snapX = wp.x, snapZ = wp.z;
    if (Math.abs(wp.x - lp.x) < Math.abs(wp.z - lp.z)) {
      snapX = lp.x;
    } else {
      snapZ = lp.z;
    }
    state._buildingSnapX = snapX;
    state._buildingSnapZ = snapZ;
    const sp = toScreen(snapX, snapZ);
    ctx.strokeStyle = "rgba(255,142,60,0.3)";
    ctx.lineWidth = zoomPx(1);
    ctx.setLineDash([4, 4]);
    const lsp = toScreen(lp.x, lp.z);
    ctx.beginPath(); ctx.moveTo(lsp.x, lsp.y); ctx.lineTo(sp.x, sp.y); ctx.stroke();
    ctx.setLineDash([]);
  }
}

// ============================================================
//  第9区：路径绘制
// ============================================================
function drawPath() {
  if (!state.layers.path) return;
  const ROAD_VISUAL_SCALE = 0.72;
  const ROAD_OUTLINE = "rgba(20,32,51,0.72)";
  // 连接段的最小可见宽度：保证缩小时不塌成 1px 细线
  const CONNECTION_MIN_WIDTH = 2;
  // 本帧统一的尺寸系数：与节点圆圈、名称字号、轮廓等共用，保证比例一致
  const zs = zoomSizeScale();
  const strokeUniformRoad = (fillColor, roadWidth, outlineColor = ROAD_OUTLINE, minWidth = 1) => {
    const innerWidth = Math.max(minWidth * zs, roadWidth * ROAD_VISUAL_SCALE * zs);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = innerWidth + zoomPx(2);
    ctx.stroke();
    ctx.strokeStyle = fillColor;
    ctx.lineWidth = innerWidth;
    ctx.stroke();
  };

  // 全局连接点集：所有道路引用的节点索引（包括不可见道路）
  const globalUsed = new Set();
  state.roads.forEach(r => r.pointIndices.forEach(i => globalUsed.add(i)));

  // 绘制全局连线
  state.connections.forEach(conn => {
    // 跨层连接系统已废弃：旧存档里的紫色跨层段不再绘制（按要求直接消失）
    if (isLayerTransition(conn)) return;
    if (!connectionVisible(conn)) return;   // 归属道路都隐藏时，连接也隐藏
    const a = state.nodes[conn.a], b = state.nodes[conn.b];
    if (!a || !b) return;
    const sa = toScreen(a.x, a.z), sb = toScreen(b.x, b.z);
    const dx = sb.x - sa.x, dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.01) return;
    const crossLayer = isCrossLayerConnection(conn);
    const sameLayer = connectionTouchesLayer(conn);
    // 草稿连接同样遵守图层隔离：当前层保持蓝色，其他层只作灰色参考。
    // 未绑定节点本身使用中性灰，从颜色上与当前层草稿连接明确区分。
    const fillColor = crossLayer
      ? (sameLayer ? "rgba(174,86,255,0.90)" : "rgba(118,124,134,0.46)")
      : (sameLayer ? "rgba(56,132,224,0.84)" : "rgba(118,124,134,0.46)");
    const outlineColor = sameLayer ? ROAD_OUTLINE : "rgba(64,70,80,0.46)";

    ctx.beginPath();
    ctx.moveTo(sa.x, sa.y); ctx.lineTo(sb.x, sb.y);
    strokeUniformRoad(fillColor, connectionVisualWidth(conn), outlineColor, CONNECTION_MIN_WIDTH);
  });

  // 其他图层道路先画、当前图层道路后画，坐标重合时当前层始终位于顶层。
  const roadsInPaintOrder = state.roads.map((road, ri) => ({ road, ri }))
    .sort((left, right) => Number(isCurrentLayerRoad(left.road)) - Number(isCurrentLayerRoad(right.road)));
  roadsInPaintOrder.forEach(({ road, ri }) => {
    if (road.pointIndices.length < 2) return;
    const pts = road.pointIndices.map(i => state.nodes[i]).filter(Boolean);
    if (pts.length < 2) return;

    const isActive = ri === state.activeRoadIndex;
    const sameLayer = isCurrentLayerRoad(road);
    // 可见道路用蓝色系，不可见用灰色系
    // 非活动道路提亮颜色，避免乍看像变灰
    const typeMismatch = !!String(state.filterRoadType || "").trim()
      && String(road.roadType || "").trim() !== String(state.filterRoadType).trim();
    const fillColor = (!sameLayer || typeMismatch)
      ? "rgba(118,124,134,0.52)"
      : road.visible
      ? (isActive ? "rgba(47,125,246,0.82)" : "rgba(74,144,226,0.68)")
      : "rgba(120,120,120,0.2)";
    const outlineColor = sameLayer && road.visible ? ROAD_OUTLINE : "rgba(64,70,80,0.48)";

    // 路径线：逐段按"起点节点的图层"上色。
    // 一条道路现在可以同时含地面段 / 高架段 / 地下段，所以不能再整条一个样式；
    // 这也让跨层道路在编辑器里能一眼看出哪一段在地面、哪一段在地下或高架。
    const segCount = road.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (!a || !b) continue;
      const layer = nodeElevationLayer(a);
      const inCurrentLayer = layer === state.elevationLayer;
      let segColor;
      if (!road.visible) {
        segColor = "rgba(120,120,120,0.2)";
      } else if (!inCurrentLayer) {
        segColor = "rgba(118,124,134,0.52)";              // 其他图层：灰色参考
      } else if (layer === "ELEVATED") {
        segColor = isActive ? "rgba(14,165,233,0.85)" : "rgba(56,189,248,0.70)";   // 高架：青
      } else if (layer === "UNDERGROUND") {
        segColor = isActive ? "rgba(129,90,246,0.85)" : "rgba(147,120,246,0.70)";  // 地下：紫
      } else {
        segColor = isActive ? "rgba(47,125,246,0.82)" : "rgba(74,144,226,0.68)";   // 地面：蓝
      }
      const segOutline = road.visible && inCurrentLayer ? ROAD_OUTLINE : "rgba(64,70,80,0.48)";
      const sa = toScreen(a.x, a.z), sb = toScreen(b.x, b.z);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      strokeUniformRoad(segColor, effectiveRoadWidth(road), segOutline);
    }
    if (road.closed) {
      const last = pts[pts.length - 1], first = pts[0];
      if (last && first) {
        const sa = toScreen(last.x, last.z), sb = toScreen(first.x, first.z);
        ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.lineTo(sb.x, sb.y);
        strokeUniformRoad(fillColor, effectiveRoadWidth(road), outlineColor);
      }
    }

  });

  // 第一遍：其他图层节点仅作为灰色参考，先画且不显示节点名称。
  const drawnInactiveNodes = new Set();
  state.roads.forEach(road => {
    if (isCurrentLayerRoad(road)) return;
    road.pointIndices.forEach(ni => {
      const p = state.nodes[ni];
      if (!p || drawnInactiveNodes.has(ni)) return;
      const sp = toScreen(p.x, p.z);
      ctx.fillStyle = "rgba(126,132,142,0.68)";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(9), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(218,222,228,0.56)";
      ctx.lineWidth = zoomPx(1.5);
      ctx.stroke();
      drawnInactiveNodes.add(ni);
    });
  });

  // 第二遍：当前图层可见道路节点，始终覆盖坐标重合的其他图层节点。
  const drawnCurrentNodes = new Set();
  state.roads.forEach(road => {
    if (!road.visible || !isCurrentLayerRoad(road)) return;
    road.pointIndices.forEach((ni, localI) => {
      const p = state.nodes[ni];
      if (!p || drawnCurrentNodes.has(ni)) return;
      const sp = toScreen(p.x, p.z);
      const isFirst = localI === 0;
      const isLast = localI === road.pointIndices.length - 1 && road.pointIndices.length > 1;
      const isSelected = state.selectedNodeIndices.includes(ni);
      const isConnAnchor = ni === state.connectAnchor;
      const r = zoomPx(9);

      let color = "#2f7df6";
      if (isSelected) color = "#ec5b56";
      else if (isConnAnchor) color = "#f4b321";
      else if (isFirst) color = "#2ab673";
      else if (isLast) color = "#00bcd4";

      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = zoomPx(1.5);
      ctx.stroke();
      drawnCurrentNodes.add(ni);

      if (state.layers.labels) {
        const labelText = p.note ? p.note : "N" + (ni + 1);
        ctx.fillStyle = p.note ? "#ec5b56" : "#66768b";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(labelText, sp.x, sp.y - r - zoomPx(8));
      }
    });
  });

  // 第三遍：当前图层隐藏道路节点仍可识别，但不会盖住可见道路节点。
  state.roads.forEach(road => {
    if (road.visible || !isCurrentLayerRoad(road)) return;
    road.pointIndices.forEach((ni, localI) => {
      const p = state.nodes[ni];
      if (!p || drawnCurrentNodes.has(ni)) return;
      const sp = toScreen(p.x, p.z);
      const r = zoomPx(9);

      ctx.fillStyle = "rgba(130,130,130,0.45)";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(180,180,180,0.4)";
      ctx.lineWidth = zoomPx(1.5);
      ctx.stroke();
      drawnCurrentNodes.add(ni);

      if (state.layers.labels) {
        const labelText = p.note ? p.note : "N" + (ni + 1);
        ctx.fillStyle = "rgba(125,135,150,0.72)";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(labelText, sp.x, sp.y - r - zoomPx(8));
      }
    });
  });

  // 选择顺序预览：按点击顺序连成黄色虚线折线，并标出 1/2/3… 的先后
  if (state.mode === "select" && state.selectedNodeIndices.length >= 2) {
    ctx.save();
    ctx.strokeStyle = "rgba(244,179,33,0.95)";
    ctx.lineWidth = zoomPx(2.5);
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    let started = false;
    state.selectedNodeIndices.forEach(ni => {
      const p = state.nodes[ni];
      if (!p) return;
      const sp = toScreen(p.x, p.z);
      if (!started) { ctx.moveTo(sp.x, sp.y); started = true; }
      else ctx.lineTo(sp.x, sp.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 选择模式下的高亮
  if (state.mode === "select") {
    state.selectedNodeIndices.forEach(ni => {
      const p = state.nodes[ni];
      if (!p) return;
      const sp = toScreen(p.x, p.z);
      ctx.strokeStyle = "rgba(255,142,60,0.6)";
      ctx.lineWidth = zoomPx(3);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(13), 0, Math.PI * 2); ctx.stroke();
    });
    // 顺序编号
    state.selectedNodeIndices.forEach((ni, i) => {
      const p = state.nodes[ni];
      if (!p) return;
      const sp = toScreen(p.x, p.z);
      ctx.fillStyle = "rgba(244,179,33,0.95)";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), sp.x, sp.y - zoomPx(17));
    });
  }

  // 连接模式下的锚点高亮（黄色外圈，与选择模式效果一致）
  if (state.mode === "connect" && state.connectAnchor >= 0) {
    const p = state.nodes[state.connectAnchor];
    if (p) {
      const sp = toScreen(p.x, p.z);
      ctx.strokeStyle = "rgba(244,179,33,0.7)";
      ctx.lineWidth = zoomPx(3);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(13), 0, Math.PI * 2); ctx.stroke();
    }
  }

}

/** 单行箭头最后绘制，避免被道路节点、名称标签或建筑覆盖。 */
function drawOneWayArrows() {
  state.roads.forEach(road => {
    const sameLayer = isCurrentLayerRoad(road);
    if (!road.oneWay || (!road.visible && sameLayer)) return;
    const pts = road.pointIndices.map(i => state.nodes[i]).filter(Boolean);
    for (let i = 0; i < pts.length - 1; i++) {
      const from = road.oneWayDirection === "REVERSE" ? pts[i + 1] : pts[i];
      const to = road.oneWayDirection === "REVERSE" ? pts[i] : pts[i + 1];
      const a = toScreen(from.x, from.z), b = toScreen(to.x, to.z);
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < 1) continue;
      const ux = dx / length, uy = dy / length;
      const mx = a.x + dx * 0.68, my = a.y + dy * 0.68;
      // 箭头形状也随统一缩放系数变化，避免"小三角配粗描边"
      const arrowSize = zoomSizeScale();
      const tipX = mx + ux * 7 * arrowSize, tipY = my + uy * 7 * arrowSize;
      const backX = mx - ux * 4 * arrowSize, backY = my - uy * 4 * arrowSize;
      const px = -uy * 4.5 * arrowSize, py = ux * 4.5 * arrowSize;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(backX + px, backY + py);
      ctx.lineTo(backX - px, backY - py);
      ctx.closePath();
      ctx.strokeStyle = sameLayer ? "rgba(255,255,255,0.96)" : "rgba(245,247,250,0.72)";
      ctx.lineWidth = zoomPx(2.5);
      ctx.stroke();
      ctx.fillStyle = sameLayer ? "#ffd400" : "rgba(82,88,98,0.72)";
      ctx.fill();
    }
  });
}

function drawOrphanNodes(roadNodeIndices, currentLayerPass) {
  const set = new Set(roadNodeIndices);
  // 左侧"按 Y 值筛选"同样作用于孤立节点（拓扑导入的点就是孤立节点）。
  const rawFilterY = (state.filterY === undefined || state.filterY === null) ? "" : String(state.filterY).trim();
  const wantY = (!rawFilterY || rawFilterY === "*") ? null : Math.round(Number(rawFilterY));
  state.nodes.forEach((node, i) => {
    if (!node || set.has(i)) return;
    if (wantY !== null && Number.isFinite(wantY) && Math.round(Number(node.y)) !== wantY) return;
    const sameLayer = nodeElevationLayer(node) === state.elevationLayer;
    if (sameLayer !== currentLayerPass) return;
    const sp = toScreen(node.x, node.z);
    // 未绑定节点固定使用灰色；其他层更淡但保留完整形状。
    ctx.fillStyle = sameLayer ? "rgba(112,120,132,0.92)" : "rgba(126,132,142,0.58)";
    ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(9), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = sameLayer ? "rgba(245,247,250,0.82)" : "rgba(218,222,228,0.48)";
    ctx.lineWidth = zoomPx(1.5);
    ctx.stroke();
    // 仅当前图层显示节点名称，其他图层只保留灰色节点形状。
    if (sameLayer && state.layers.labels) {
      const labelText = node.note ? node.note : "N" + (i + 1);
      ctx.fillStyle = node.note ? "#ec5b56" : "#66768b";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(labelText, sp.x, sp.y - zoomPx(13));
    }
  });
  // 草稿与跨层连接已经在 drawPath 中统一绘制，避免当前层重复描边导致颜色失真。
}

function getRoadLabelWorldPos(road) {
  if (road.labelPos) return road.labelPos;
  const pts = road.pointIndices.map(i => state.nodes[i]).filter(Boolean);
  if (pts.length < 2) return { x: 0, z: 0 };
  if (pts.length === 2) {
    return { x: (pts[0].x + pts[1].x) / 2, z: (pts[0].z + pts[1].z) / 2 };
  }
  const mi = Math.floor(pts.length / 2);
  if (mi >= 1) return { x: (pts[mi - 1].x + pts[mi].x) / 2, z: (pts[mi - 1].z + pts[mi].z) / 2 };
  return { x: pts[0].x, z: pts[0].z };
}

function drawRoadLabelOverlay() {
  state.roadLabelBoxes = [];
  state.roads.forEach((road, ri) => {
    // 其他图层只保留灰色道路轮廓，不绘制道路名称。
    if (!isCurrentLayerRoad(road)) return;
    if (road.pointIndices.length < 2) return;
    const wp = getRoadLabelWorldPos(road);
    const sp = toScreen(wp.x, wp.z);
    const displayName = (road.name || "").split("|")[0] || "";
    if (!displayName) return;
    const fontSize = roadLabelFontPx(road);
    ctx.font = "bold " + fontSize + "px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const metrics = ctx.measureText(displayName);
    const tw = metrics.width + 8;
    const th = fontSize + 6;
    if (road.visible) {
      // 可见道路：白色标签 + 蓝色边框
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.strokeStyle = "rgba(47,125,246,0.3)";
      ctx.lineWidth = zoomPx(1);
      ctx.strokeRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.fillStyle = "#142033";
    } else {
      // 当前图层内被隐藏的道路使用灰色名称。
      ctx.fillStyle = "rgba(220,220,220,0.5)";
      ctx.fillRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.strokeStyle = "rgba(160,160,160,0.3)";
      ctx.lineWidth = zoomPx(1);
      ctx.strokeRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.fillStyle = "rgba(140,140,140,0.7)";
    }
    ctx.fillText(displayName, sp.x, sp.y);
    if (ri === state.activeRoadIndex && road.visible) {
      state.roadLabelBoxes.push({
        roadIdx: ri, x: sp.x - tw / 2, y: sp.y - th / 2, w: tw, h: th,
        worldPos: wp
      });
    }
  });
}

function hitRoadLabel(screenX, screenY) {
  for (const box of state.roadLabelBoxes) {
    if (screenX >= box.x && screenX <= box.x + box.w &&
        screenY >= box.y && screenY <= box.y + box.h) {
      return box;
    }
  }
  return null;
}

function hitAnyRoadLabel(screenX, screenY) {
  // 只检测当前图层；其他图层标签拒绝右键、切换和元信息操作。
  const results = [];
  state.roads.forEach((road, ri) => {
    if (!isCurrentLayerRoad(road)) return;
    if (road.pointIndices.length < 2) return;
    const wp = getRoadLabelWorldPos(road);
    const sp = toScreen(wp.x, wp.z);
    const displayName = (road.name || "").split("|")[0] || "";
    if (!displayName) return;
    const fontSize = roadLabelFontPx(road);
    ctx.font = "bold " + fontSize + "px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.textAlign = "center";
    const metrics = ctx.measureText(displayName);
    const tw = metrics.width + 8;
    const th = fontSize + 6;
    if (screenX >= sp.x - tw / 2 && screenX <= sp.x + tw / 2 &&
        screenY >= sp.y - th / 2 && screenY <= sp.y + th / 2) {
      results.push({ roadIdx: ri, x: sp.x - tw / 2, y: sp.y - th / 2, w: tw, h: th, worldPos: wp });
    }
  });
  return results.length > 0 ? results[0] : null;
}

// ============================================================
//  第10区：拾取/碰撞检测
// ============================================================
function pickPointIndex(screenX, screenY, worldR) {
  const road = getActiveRoad();
  if (!road || road.pointIndices.length === 0) return -1;
  let best = -1, bestDist = Infinity;
  road.pointIndices.forEach((ni) => {
    const p = state.nodes[ni];
    if (!p) return;
    const sp = toScreen(p.x, p.z);
    const d = Math.hypot(screenX - sp.x, screenY - sp.y);
    if (d < bestDist && d < worldR) {
      bestDist = d; best = ni;
    }
  });
  return best;
}

function pickNodeIndex(screenX, screenY, worldR, excludeIndex = -1) {
  let best = -1, bestDist = Infinity;
  state.nodes.forEach((p, i) => {
    // 跨层道路的异层节点也允许拾取：选择工具据此把异层节点合并进同一条道路（跨层融合）。
    // 不属于任何"在当前图层可见的道路"的异层节点仍然不可拾取（避免误操作别的图层）。
    if (!p || i === excludeIndex) return;
    if (nodeElevationLayer(p) !== state.elevationLayer) {
      // 这里必须用"未按图层过滤"的归属查询：findNodeRoadOwner 只返回本层可见的道路，
      // 拿它判断会把绑定在异层道路上的节点误当成自由节点。
      const owners = state.roads.filter(road => (road.pointIndices || []).includes(i));
      // 自由节点（尚未绑定任何道路）允许拾取 → 这样才能跨层新建道路；
      // 绑定在纯异层道路上的节点不可拾取，避免误操作别的图层。
      if (owners.length > 0 && !owners.some(road => isCurrentLayerRoad(road))) return;
    }
    const sp = toScreen(p.x, p.z);
    const d = Math.hypot(screenX - sp.x, screenY - sp.y);
    if (d < bestDist && d < worldR) {
      bestDist = d; best = i;
    }
  });
  return best;
}

/** 与 pickNodeIndex 命中逻辑相同，但不限制当前图层；仅用于右键菜单给出提示。 */
function pickNodeIndexAnyLayer(screenX, screenY, hitPx) {
  let best = -1, bestDist = Infinity;
  state.nodes.forEach((p, i) => {
    if (!p) return;
    const sp = toScreen(p.x, p.z);
    const d = Math.hypot(screenX - sp.x, screenY - sp.y);
    if (d < bestDist && d < hitPx) { bestDist = d; best = i; }
  });
  return best;
}

function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

  /** 按 roadId 找道路：跨层转换记录的是 fromRoadId / toRoadId。 */
  function findRoadById(roadId) {
    if (!roadId) return null;
    return state.roads.find(r => r.roadId === roadId) || null;
  }

  /**
   * 连接是否可见：跨层连接归属"起点所属道路"（ownerRoadId，旧存档回退 fromRoadId），
   * 因此只在**归属道路隐藏时**隐藏——它是那条道路的延伸，不因终点道路的隐藏而消失。
   * 草稿链等不属于任何道路，始终可见。
   */
  function connectionVisible(conn) {
    if (!conn || !isLayerTransition(conn)) return true;
    const owner = findRoadById(conn.ownerRoadId || conn.fromRoadId);
    if (!owner) return true;                 // 找不到归属道路时不做过度隐藏
    return owner.visible !== false;
  }

function pickConnectionHit(screenX, screenY, hitPx) {
  const worldP = toWorld(screenX, screenY);
  let best = null, bestDist = Infinity;
  // 检查道路内连线
  state.roads.forEach(road => {
    if (!isCurrentLayerRoad(road)) return;
    const pts = road.pointIndices.map(i => state.nodes[i]).filter(Boolean);
    for (let i = 1; i < pts.length; i++) {
      const d = distToSegment(worldP.x, worldP.z, pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
      // 判定用屏幕像素：与"线宽固定为屏幕像素"的绘制保持一致
      const halfWidthPx = Math.max(hitPx, zoomPx(effectiveRoadWidth(road) * 0.72 / 2));
      if (d < bestDist && d * state.view.scale <= halfWidthPx) {
        bestDist = d;
        best = { type: "road-segment", roadIdx: state.roads.indexOf(road), segIdx: i - 1 };
      }
    }
  });
  // 检查全局连线
  state.connections.forEach(conn => {
    if (!connectionTouchesLayer(conn)) return;
    if (!connectionVisible(conn)) return;   // 与绘制保持一致：看不见就点不到
    const a = state.nodes[conn.a], b = state.nodes[conn.b];
    if (!a || !b) return;
    const d = distToSegment(worldP.x, worldP.z, a.x, a.z, b.x, b.z);
    const halfWidthPx = Math.max(hitPx, zoomPx(connectionVisualWidth(conn) * 0.72 / 2));
    if (d < bestDist && d * state.view.scale <= halfWidthPx) {
      bestDist = d;
      best = { type: "global-connection", conn };
    }
  });
  return best;
}

function pickLayerTransitionHit(screenX, screenY, hitPx) {
  const worldPoint = toWorld(screenX, screenY);
  let best = null, bestDistance = Infinity;
  state.connections.forEach(connection => {
    if (!isLayerTransition(connection) || !connectionTouchesLayer(connection)) return;
    const a = state.nodes[connection.a], b = state.nodes[connection.b];
    if (!a || !b) return;
    const distance = distToSegment(worldPoint.x, worldPoint.z, a.x, a.z, b.x, b.z);
    if (distance < bestDistance && distance * state.view.scale < hitPx) {
      bestDistance = distance;
      best = connection;
    }
  });
  return best;
}

function drawPlacementPreview() {
  if (state.mode !== "create" || state.toolbarSet !== "road") return;
  const wp = toWorld(state.mouseSX, state.mouseSY);
  // 吸附到 16 格网格
  const GRID_STEP = 16;
  const snappedX = Math.round(wp.x / GRID_STEP) * GRID_STEP;
  const snappedZ = Math.round(wp.z / GRID_STEP) * GRID_STEP;
  const sp = toScreen(snappedX, snappedZ);

  // 临近节点对齐辅助线
  let snapTarget = null;
  const snapR = 26;
  state.nodes.forEach((node, i) => {
    if (!node || nodeElevationLayer(node) !== state.elevationLayer) return;
    const nsp = toScreen(node.x, node.z);
    const d = Math.hypot(state.mouseSX - nsp.x, state.mouseSY - nsp.y);
    if (d < snapR) snapTarget = node;
  });

  if (snapTarget) {
    const nsp = toScreen(snapTarget.x, snapTarget.z);
    ctx.strokeStyle = "rgba(244,179,33,0.6)";
    ctx.lineWidth = zoomPx(2);
    ctx.beginPath(); ctx.arc(nsp.x, nsp.y, zoomPx(21), 0, Math.PI * 2); ctx.stroke();
  } else {
    ctx.fillStyle = "rgba(47,125,246,0.3)";
    ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(10), 0, Math.PI * 2); ctx.fill();
  }
}

function drawPlayerMarker() {
  if (!state.settings.showPlayerPosition || !state.playerPosition) return;
  const p = state.playerPosition;
  const sp = toScreen(p.x, p.z);
  if (sp.x < -24 || sp.y < -24 || sp.x > state.mapWidth + 24 || sp.y > state.mapHeight + 24) return;

  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(sp.x, sp.y);
  ctx.rotate((Number(p.yaw) || 0) * Math.PI / 180 + Math.PI);
  // 玩家三角固定屏幕尺寸（不随缩放变化）
  ctx.beginPath();
  ctx.moveTo(0, -11.55);
  ctx.lineTo(10, 5.77);
  ctx.lineTo(-10, 5.77);
  ctx.closePath();
  ctx.shadowColor = "rgba(22,101,52,0.35)";
  ctx.shadowBlur = 7;
  ctx.fillStyle = "#22c55e";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#ffffff";
  // 玩家三角与其白边都固定为屏幕尺寸：这里不套任何缩放变换，线宽也用基础值。
  ctx.lineWidth = 2.2;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const dpr = window.devicePixelRatio || 1;
  ctx.scale(dpr, dpr);

  if (state.layers.base) drawBaseMap();
  if (state.layers.path) {
    const allUsed = new Set();
    state.roads.forEach(r => r.pointIndices.forEach(i => allUsed.add(i)));
    // 灰色的其他层孤立节点在底层，当前层道路与节点始终覆盖它们。
    drawOrphanNodes(allUsed, false);
    drawPath();
    drawOrphanNodes(allUsed, true);
  }
  drawRoadLabelOverlay();
  drawSavedDistricts();
  drawSavedBuildings();
  if (state.mode === "district") drawDistrictPolygon();
  if (state.mode === "building-create") drawBuildingPolygon();
  drawPlacementPreview();
  drawDistrictLabels();
  drawBuildingLabels();
  if (state.layers.path) drawOneWayArrows();
  drawPlayerMarker();
}

// ============================================================
//  第11区：选择 & 模式管理
// ============================================================
function pickAnyPointIndex(screenX, screenY, worldR) {
  return pickNodeIndex(screenX, screenY, worldR);
}

function isPointSelected(nodeIdx) {
  return state.selectedNodeIndices.includes(nodeIdx);
}

function togglePointSelection(nodeIdx) {
  const idx = state.selectedNodeIndices.indexOf(nodeIdx);
  if (idx >= 0) state.selectedNodeIndices.splice(idx, 1);
  else state.selectedNodeIndices.push(nodeIdx);
}

function setMode(next) {
  state.mode = next;
  state.connectAnchor = -1;
  state.dragMode = "";
  state.districtPoints = [];
  state.buildingPoints = [];
  state._buildingSnapX = null; state._buildingSnapZ = null; state._closeHint = false;
  state.selectedNodeIndices = [];
  canvas.classList.remove("cursor-pan", "cursor-delete", "cursor-edit", "cursor-select", "dragging");
  connectHintEl.style.display = "none";

  const modeNames = {
    pan: "平移", create: "创建", edit: "修改",
    connect: "连接", split: "分割", delete: "删除", district: "选区",
    select: "选择", "building-create": "创建建筑",
    "building-delete": "删除建筑", "building-merchant": "添加场所"
  };
  const modeTips = {
    pan: "平移模式：拖拽移动视图", create: "创建模式：点击画布加点",
    edit: "修改模式：拖拽节点/标签", connect: "连接模式：点击两个节点创建连线",
    split: "分割模式：点击道路中间节点，将道路分成两条",
    delete: "删除模式：点击节点或连线删除", district: "选区模式：点击画布添加顶点",
    select: "选择模式：点击节点选中", "building-create": "建筑模式：点击画布添加顶点",
    "building-delete": "删除建筑模式：点击建筑删除", "building-merchant": "场所模式：点击建筑内部添加场所"
  };

  modeChipEl.textContent = "模式: " + (modeNames[next] || next);
  modeText2El.textContent = modeTips[next] || "";

  if (next === "pan") canvas.classList.add("cursor-pan");
  else if (next === "delete") canvas.classList.add("cursor-delete");
  else if (next === "edit") canvas.classList.add("cursor-edit");
  else if (next === "select" || next === "split") canvas.classList.add("cursor-select");

  updateSelectUI();

  const activeToolbar = state.toolbarSet === "road"
    ? document.getElementById("roadToolbar")
    : document.getElementById("buildingToolbar");
  if (activeToolbar) {
    activeToolbar.querySelectorAll(".tool-btn[data-mode]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.mode === next);
    });
  }
  draw();
}

function switchToolbar(toolbarSet) {
  state.toolbarSet = toolbarSet;
  state.connectAnchor = -1;
  state.dragMode = "";
  state.districtPoints = [];
  state.buildingPoints = [];
  state.selectedNodeIndices = [];
  document.getElementById("roadToolbar").style.display = toolbarSet === "road" ? "flex" : "none";
  document.getElementById("buildingToolbar").style.display = toolbarSet === "building" ? "flex" : "none";
  if (toolbarSet === "road") setMode("create");
  else setMode("pan");
}

document.querySelectorAll("#roadToolbar .tool-btn[data-mode]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode));
});
document.querySelectorAll("#buildingToolbar .tool-btn[data-mode]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode));
});
document.getElementById("switchToBuildingBtn").addEventListener("click", () => switchToolbar("building"));
document.getElementById("switchToRoadBtn").addEventListener("click", () => switchToolbar("road"));

function updateConnectHint() {
  if (state.connectAnchor < 0) {
    connectHintEl.style.display = "none";
  } else {
    connectHintEl.style.display = "block";
    const anchorLayer = nodeElevationLayer(state.nodes[state.connectAnchor]);
    const layerText = ELEVATION_LAYER_LABELS[anchorLayer] || anchorLayer;
    connectHintTextEl.textContent = "起点: N" + (state.connectAnchor + 1)
      + `（${layerText}）→ 可切换图层后点击终点`;
  }
}

function roadOwnersForNode(nodeIdx) {
  return state.roads.filter(road => road.pointIndices.includes(nodeIdx));
}

function isRoadEndpoint(road, nodeIdx) {
  return road?.pointIndices?.length > 0
    && (road.pointIndices[0] === nodeIdx || road.pointIndices[road.pointIndices.length - 1] === nodeIdx);
}

function replaceSharedNode(discardIndex, keepIndex) {
  state.roads.forEach(road => {
    road.pointIndices = road.pointIndices.map(index => index === discardIndex ? keepIndex : index)
      .filter((index, position, values) => position === 0 || index !== values[position - 1]);
  });
  state.connections.forEach(connection => {
    if (connection.a === discardIndex) connection.a = keepIndex;
    if (connection.b === discardIndex) connection.b = keepIndex;
  });
  const seen = new Set();
  state.connections = state.connections.filter(connection => {
    if (connection.a === connection.b) return false;
    const key = `${connection.kind || ""}:${Math.min(connection.a, connection.b)}:${Math.max(connection.a, connection.b)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  state.selectedNodeIndices = [...new Set(state.selectedNodeIndices
    .map(index => index === discardIndex ? keepIndex : index))];
  if (state.selectedIndex === discardIndex) state.selectedIndex = keepIndex;
  state.nodes[discardIndex] = null;
}

function orderSelectedChain(nodeIndices, preferredStart = nodeIndices[0]) {
  const selected = new Set(nodeIndices);
  const drafts = state.connections.filter(connection => isDraftConnection(connection)
    && (selected.has(connection.a) || selected.has(connection.b)));
  if (drafts.some(connection => !selected.has(connection.a) || !selected.has(connection.b))) {
    return { error: "选中的未绑定节点还连接着未选节点，无法确认应合并的范围" };
  }
  if (drafts.length === 0) return { order: [...nodeIndices], drafts: [] };
  const closed = nodeIndices.length >= 3 && drafts.length === nodeIndices.length;
  if (!closed && drafts.length !== nodeIndices.length - 1) {
    return { error: "未绑定节点必须组成一条连续单链，或首尾相接的环线" };
  }
  const adjacent = new Map(nodeIndices.map(index => [index, []]));
  drafts.forEach(connection => {
    adjacent.get(connection.a).push(connection.b);
    adjacent.get(connection.b).push(connection.a);
  });
  if ([...adjacent.values()].some(neighbors => neighbors.length > 2)) {
    return { error: "未绑定节点存在分叉，禁止自动判断连接顺序" };
  }
  const endpoints = nodeIndices.filter(index => adjacent.get(index).length === 1);
  if (closed && [...adjacent.values()].some(neighbors => neighbors.length !== 2)) {
    return { error: "环线中的每个节点必须恰好连接前后两个节点" };
  }
  if (nodeIndices.length > 1 && endpoints.length !== 2) {
    if (!closed) return { error: "未绑定节点不是一条完整单链" };
  }
  if (!closed && nodeIndices.length > 1 && !endpoints.includes(preferredStart)) {
    return { error: "第一个选中的未绑定节点必须是链的端点，以明确连接方向" };
  }
  const order = [];
  let previous = -1, current = preferredStart;
  while (current != null && current >= 0) {
    if (order.includes(current)) break;
    order.push(current);
    const next = adjacent.get(current).find(index => index !== previous);
    previous = current;
    current = next;
  }
  if (order.length !== nodeIndices.length) return { error: "未绑定节点链不连续" };
  return { order, drafts, closed };
}

function orderUnboundChainFromAnchor(nodeIndices, anchorIdx) {
  if (nodeIndices.length === 0) return { error: "没有选中可合并的未绑定节点" };
  const selected = new Set(nodeIndices);
  const drafts = state.connections.filter(connection => isDraftConnection(connection)
    && (selected.has(connection.a) || selected.has(connection.b)));
  if (drafts.some(connection => !selected.has(connection.a) || !selected.has(connection.b))) {
    return { error: "选中的未绑定节点还连接着未选节点，无法确认应合并的范围" };
  }

  const anchor = state.nodes[anchorIdx];
  const distanceFromAnchor = index => {
    const node = state.nodes[index];
    return anchor && node ? Math.hypot(anchor.x - node.x, anchor.z - node.z) : Infinity;
  };

  if (drafts.length === 0) {
    // 没有草稿连线时，严格按"点击顺序"成链：第一个点的下一个点、再下一个……
    // 顺序由画布上的黄色虚线实时显示，用户可自主核对与调整。
    return { order: [...nodeIndices], drafts: [] };
  }

  const degree = new Map(nodeIndices.map(index => [index, 0]));
  drafts.forEach(connection => {
    degree.set(connection.a, (degree.get(connection.a) || 0) + 1);
    degree.set(connection.b, (degree.get(connection.b) || 0) + 1);
  });
  const endpoints = nodeIndices.filter(index => degree.get(index) === 1);
  if (nodeIndices.length > 1 && endpoints.length !== 2) {
    return { error: "未绑定节点必须组成一条连续、无环、无分叉的单链" };
  }
  const preferredStart = endpoints.includes(nodeIndices[0])
    ? nodeIndices[0]
    : endpoints.length > 0
      ? endpoints.reduce((best, index) => distanceFromAnchor(index) < distanceFromAnchor(best) ? index : best)
      : nodeIndices[0];
  return orderSelectedChain(nodeIndices, preferredStart);
}

function removeDraftConnections(drafts) {
  const consumed = new Set(drafts);
  state.connections = state.connections.filter(connection => !consumed.has(connection));
}

function mergeUnboundChainIntoRoad(road, anchor, chain) {
  if (!road || !chain?.order?.length || !isRoadEndpoint(road, anchor)) return false;
  const order = [...chain.order];
  const atTail = road.pointIndices[road.pointIndices.length - 1] === anchor;
  // 目标：order[0] 必须是与锚点相邻的那一端。
  // 有草稿线时 order 已按拓扑排好（离锚点最近的端点在前）；无草稿线时才按几何判断朝向。
  if ((chain.drafts || []).length === 0 && order.length >= 2) {
    const anchorNode = state.nodes[anchor];
    const dist = idx => {
      const n = state.nodes[idx];
      return anchorNode && n ? Math.hypot(anchorNode.x - n.x, anchorNode.z - n.z) : Infinity;
    };
    if (dist(order[0]) > dist(order[order.length - 1])) order.reverse();
  }
  if (atTail) {
    road.pointIndices.push(...order);
  } else {
    road.pointIndices.unshift(...[...order].reverse());
  }
  removeDraftConnections(chain.drafts || []);
  return true;
}

function roadDisplayName(road) {
  return (road?.name || "").split("|")[0] || "未命名道路";
}

/**
 * 删除整条道路及其几何：节点与连接一并删除；
 * 与其他道路相交（仍被别的道路引用）的节点只释放本道路的所有权，不删除。
 * 返回被删除道路的显示名。
 */
function deleteRoadAndGeometry(roadIdx) {
  const road = state.roads[roadIdx];
  if (!road) return "";
  const name = roadDisplayName(road);
  const nodeIndices = [...(road.pointIndices || [])];
  const roadId = road.roadId;
  pushHistory();
  state.roads.splice(roadIdx, 1);
  // 道路已移除，此时仍被引用的节点即为"相交部分"，予以保留
  const orphaned = new Set();
  nodeIndices.forEach(idx => {
    if (roadOwnersForNode(idx).length === 0) orphaned.add(idx);
  });
  if (orphaned.size > 0) {
    state.nodes = state.nodes.map((node, i) => (orphaned.has(i) ? null : node));
    state.connections = state.connections.filter(c => !orphaned.has(c.a) && !orphaned.has(c.b));
  }
  // 清掉归属该道路的连接（草稿链 / 跨层段的归属字段）
  state.connections = state.connections.filter(c =>
    c.fromRoadId !== roadId && c.toRoadId !== roadId && c.ownerRoadId !== roadId);
  state.selectedNodeIndices = (state.selectedNodeIndices || []).filter(i => !orphaned.has(i));
  if (state.activeRoadIndex >= state.roads.length) {
    state.activeRoadIndex = state.roads.length > 0 ? state.roads.length - 1 : -1;
  }
  pruneGraphReferences();
  refreshAll();
  return name;
}

/**
 * 把复杂选择形成的连接段划归给指定道路。
 * 能安全延长端点时直接延长；否则创建同名、同元信息的分支路段。
 * 其他道路仅共享交汇节点，不会被删除或改写。
 */
function assignSelectedSequenceToRoad(targetRoad, selectedIndices) {
  if (!targetRoad || selectedIndices.length < 2) return { error: "没有可划归的道路连接" };
  const selected = [...new Set(selectedIndices)];
  if (selected.length < 2) return { error: "至少需要两个不同节点" };
  const chain = orderSelectedChain(selected, selected[0]);
  if (chain.error) return chain;

  const targetNodes = new Set(targetRoad.pointIndices);
  const selectedTargetNodes = chain.order.filter(index => targetNodes.has(index));
  if (selectedTargetNodes.length === 0) return { error: "所选节点中没有目标道路的节点" };

  // 只有一个目标道路节点且位于所选链端点时，可以无歧义地延长目标道路。
  if (selectedTargetNodes.length === 1) {
    const anchor = selectedTargetNodes[0];
    const atStart = chain.order[0] === anchor;
    const atEnd = chain.order[chain.order.length - 1] === anchor;
    if (atStart || atEnd) {
      const needsBranchSplit = !isRoadEndpoint(targetRoad, anchor);
      if (!needsBranchSplit || (!targetRoad.closed && splitRoadForBranch(targetRoad, anchor))) {
        const outward = atStart ? chain.order.slice(1) : chain.order.slice(0, -1).reverse();
        if (mergeUnboundChainIntoRoad(targetRoad, anchor,
            { order: outward, drafts: chain.drafts })) {
          return { road: targetRoad, branch: false, count: outward.length };
        }
      }
    }
  }

  // 多个交汇点、闭合道路或选择链从中间穿过目标道路时，用同名分支表达连接归属。
  const branch = { ...targetRoad };
  branch.roadId = generateUniqueRoadId("ROAD");
  branch.pointIndices = [...chain.order];
  branch.closed = false;
  branch.visible = true;
  state.roads.push(branch);
  removeDraftConnections(chain.drafts || []);
  return { road: branch, branch: true, count: chain.order.length };
}

function splitRoadForBranch(road, anchor) {
  if (!road || road.closed) return null;
  const splitIndex = road.pointIndices.indexOf(anchor);
  if (splitIndex <= 0 || splitIndex >= road.pointIndices.length - 1) return null;
  const previousRoadId = road.roadId;
  const previousEndNode = road.pointIndices[road.pointIndices.length - 1];
  const continuationRoad = {
    ...road,
    roadId: generateUniqueRoadId("ROAD_BRANCH"),
    pointIndices: road.pointIndices.slice(splitIndex),
    labelPos: null,
    meta: road.meta ? JSON.parse(JSON.stringify(road.meta)) : null
  };
  road.pointIndices = road.pointIndices.slice(0, splitIndex + 1);
  state.connections.forEach(connection => {
    if (connection.a === previousEndNode && connection.fromRoadId === previousRoadId) {
      connection.fromRoadId = continuationRoad.roadId;
    }
    if (connection.b === previousEndNode && connection.toRoadId === previousRoadId) {
      connection.toRoadId = continuationRoad.roadId;
    }
  });
  state.roads.splice(state.roads.indexOf(road) + 1, 0, continuationRoad);
  return continuationRoad;
}

function splitRoadAtNode(nodeIdx) {
  let candidates = state.roads.filter(road => isCurrentLayerRoad(road)
    && road.pointIndices.indexOf(nodeIdx) > 0
    && road.pointIndices.indexOf(nodeIdx) < road.pointIndices.length - 1);
  if (candidates.length === 0) {
    showStatus("只能在道路的中间节点处分割", "error");
    return;
  }
  const active = getActiveRoad();
  let road = candidates.includes(active) ? active : candidates[0];
  if (!candidates.includes(active) && candidates.length > 1) {
    const lines = candidates.map((candidate, index) => `${index + 1} = ${(candidate.name || "").split("|")[0]}`).join("\n");
    const choice = Number(prompt(`该节点属于多条道路，请选择要分割的道路：\n${lines}\n0 = 取消`, "0"));
    if (!Number.isInteger(choice) || choice < 1 || choice > candidates.length) return;
    road = candidates[choice - 1];
  }
  if (road.closed) {
    showStatus("闭合道路请先解除闭合状态，再执行分割", "error");
    return;
  }
  const newName = requestRoadName();
  if (!newName) return;
  const splitIndex = road.pointIndices.indexOf(nodeIdx);
  const previousRoadId = road.roadId;
  const previousEndNode = road.pointIndices[road.pointIndices.length - 1];
  pushHistory();
  const secondRoad = {
    ...road,
    name: newName,
    roadId: generateUniqueRoadId("ROAD_SPLIT"),
    pointIndices: road.pointIndices.slice(splitIndex),
    labelPos: null,
    meta: road.meta ? JSON.parse(JSON.stringify(road.meta)) : null
  };
  road.pointIndices = road.pointIndices.slice(0, splitIndex + 1);
  state.connections.forEach(connection => {
    if (connection.a === previousEndNode && connection.fromRoadId === previousRoadId) {
      connection.fromRoadId = secondRoad.roadId;
    }
    if (connection.b === previousEndNode && connection.toRoadId === previousRoadId) {
      connection.toRoadId = secondRoad.roadId;
    }
  });
  const insertIndex = state.roads.indexOf(road) + 1;
  state.roads.splice(insertIndex, 0, secondRoad);
  state.activeRoadIndex = insertIndex;
  refreshAll();
  showStatus("道路已在共享节点处分割为两条独立道路", "success");
}

function performConnect(aIdx, bIdx) {
  if (aIdx === bIdx) return;
  const a = state.nodes[aIdx], b = state.nodes[bIdx];
  if (!a || !b) {
    showStatus("节点无效", "error");
    return;
  }
  const fromLayer = nodeElevationLayer(a), toLayer = nodeElevationLayer(b);
  // 跨层不再创建紫色转换对象：节点各自保留图层，按普通连接处理，
  // 道路随后即可同时包含地上段与地下段（"一条高速跨层"的正确做法）。
  const crossLayer = false;
  const exists = state.connections.some(c =>
    (c.a === aIdx && c.b === bIdx) || (c.a === bIdx && c.b === aIdx));
  if (exists) {
    showStatus("这两个节点已经连接", "error");
    return;
  }
  const aOwners = roadOwnersForNode(aIdx), bOwners = roadOwnersForNode(bIdx);
  if (!crossLayer) {
    if (aOwners.length === 0 && bOwners.length === 0) {
      pushHistory();
      state.connections.push({ kind: "DRAFT", a: aIdx, b: bIdx, crossLayer: false, elevationLayer: toLayer });
      refreshAll();
      showStatus("已连接未绑定节点；创建或扩展道路后会转为正式路段", "success");
      return;
    }
    if (aOwners.length === 0 || bOwners.length === 0) {
      showStatus("道路节点与未绑定节点请使用选择工具合并，连接工具不会自动决定归属", "error");
      return;
    }
    const commonRoad = aOwners.find(road => bOwners.includes(road));
    if (commonRoad) {
      if (!isRoadEndpoint(commonRoad, aIdx) || !isRoadEndpoint(commonRoad, bIdx)) {
        showStatus("环线只能连接同一道路的首、尾端点", "error");
        return;
      }
      if (commonRoad.closed) {
        showStatus("这条道路已经是环线", "success");
        return;
      }
      pushHistory();
      if (!setRoadClosed(commonRoad, true)) return;
      refreshAll();
      showStatus("已连接首尾端点并创建环线", "success");
      return;
    }
    const samePosition = Math.hypot(a.x - b.x, a.z - b.z) < 0.01;
    if (!samePosition) {
      if (aOwners.length !== 1 || bOwners.length !== 1
          || !isRoadEndpoint(aOwners[0], aIdx) || !isRoadEndpoint(bOwners[0], bIdx)) {
        showStatus("划归空缺路段要求两端各自只对应一条道路的端点", "error");
        return;
      }
      const aName = (aOwners[0].name || "").split("|")[0];
      const bName = (bOwners[0].name || "").split("|")[0];
      const choice = prompt(`两个端点并未重合。请选择空缺路段归属：\n1 = ${aName}\n2 = ${bName}\n0 = 取消（也可用选择工具创建第三条道路）`, "0");
      if (choice !== "1" && choice !== "2") {
        showStatus("已取消划归；可用选择工具把两端创建为新的有名道路", "error");
        return;
      }
      const ownerRoad = choice === "1" ? aOwners[0] : bOwners[0];
      const ownerNode = choice === "1" ? aIdx : bIdx;
      const sharedNode = choice === "1" ? bIdx : aIdx;
      pushHistory();
      if (ownerRoad.pointIndices[0] === ownerNode) ownerRoad.pointIndices.unshift(sharedNode);
      else ownerRoad.pointIndices.push(sharedNode);
      refreshAll();
      showStatus(`空缺路段已明确划归 ${choice === "1" ? aName : bName}，另一端成为共享节点`, "success");
      return;
    }
    if ([...aOwners, ...bOwners].some(road => !isRoadEndpoint(road, road.pointIndices.includes(aIdx) ? aIdx : bIdx))) {
      showStatus("只能合并道路端点；中间节点请先使用分割工具", "error");
      return;
    }
    pushHistory();
    replaceSharedNode(bIdx, aIdx);
    refreshAll();
    showStatus("已合并为共享路口节点；节点本身不归属于任何单一道路", "success");
    return;
  }

  if (aOwners.length !== 1 || bOwners.length !== 1
      || !isRoadEndpoint(aOwners[0], aIdx) || !isRoadEndpoint(bOwners[0], bIdx)) {
    showStatus("跨层转换必须连接两条道路各自唯一的端点", "error");
    return;
  }
  if (fromLayer !== "GROUND" && toLayer !== "GROUND") {
    showStatus("高架与地下不能直接连接，必须经过地面层", "error");
    return;
  }
  // 跨层连接归属"起点所属的那条道路"，并视为它的延伸：
  // 等级 / 车道 / 宽度 / 限速全部与起点道路保持一致（不再取两条路的较小值）。
  const ownerRoad = aOwners[0];
  pushHistory();
  state.connections.push({
    kind: "LAYER_TRANSITION", id: `TRANSITION_${Date.now()}`,
    a: aIdx, b: bIdx, crossLayer: true, fromLayer, toLayer, transitionMode: "GENERAL",
    fromRoadId: ownerRoad.roadId, toRoadId: bOwners[0].roadId,
    ownerRoadId: ownerRoad.roadId,
    level: ownerRoad.level, lanes: ownerRoad.lanes || 1,
    roadWidth: effectiveRoadWidth(ownerRoad),
    speed: ownerRoad.speed || 30
  });
  refreshAll();
  showStatus("已创建跨层转换", "success");
}

// ============================================================
//  第12区：区域绘制 & CRUD
// ============================================================
function drawDistrictPolygon() {
  if (state.districtPoints.length < 1) return;
  const pts = [...state.districtPoints];
  // 绘制已有点之间的边
  if (pts.length >= 2) {
    ctx.beginPath();
    const sp0 = toScreen(pts[0].x, pts[0].z);
    ctx.moveTo(sp0.x, sp0.y);
    for (let i = 1; i < pts.length; i++) {
      const sp = toScreen(pts[i].x, pts[i].z);
      ctx.lineTo(sp.x, sp.y);
    }
    if (pts.length > 2) ctx.closePath();
    ctx.fillStyle = "rgba(46,204,113,0.08)";
    ctx.fill();
    ctx.strokeStyle = "rgba(46,204,113,0.5)";
    ctx.lineWidth = zoomPx(3);
    ctx.setLineDash([6, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 从最后一个点到鼠标光标的引导虚线（加粗）
  const lastPt = pts[pts.length - 1];
  const snapX = state._districtSnapX != null ? state._districtSnapX : (toWorld(state.mouseSX, state.mouseSY)).x;
  const snapZ = state._districtSnapZ != null ? state._districtSnapZ : (toWorld(state.mouseSX, state.mouseSY)).z;
  const lpSp = toScreen(lastPt.x, lastPt.z);
  const csSp = toScreen(snapX, snapZ);
  ctx.strokeStyle = "rgba(80,150,100,0.55)";
  ctx.lineWidth = zoomPx(2.5);
  ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(lpSp.x, lpSp.y); ctx.lineTo(csSp.x, csSp.y); ctx.stroke();
  ctx.setLineDash([]);
  // 光标位置预览点
  ctx.fillStyle = "rgba(80,150,100,0.5)";
  ctx.beginPath(); ctx.arc(csSp.x, csSp.y, zoomPx(3), 0, Math.PI * 2); ctx.fill();

  // 接近首点时高亮第一个点
  if (state._closeHint && pts.length >= 2) {
    const fsp = toScreen(pts[0].x, pts[0].z);
    ctx.strokeStyle = "rgba(46,204,113,0.8)";
    ctx.lineWidth = zoomPx(3);
    ctx.beginPath(); ctx.arc(fsp.x, fsp.y, zoomPx(10), 0, Math.PI * 2); ctx.stroke();
  }

  pts.forEach(p => {
    const sp = toScreen(p.x, p.z);
    ctx.fillStyle = "#2ecc71";
    ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(4), 0, Math.PI * 2); ctx.fill();
  });
}

function saveDistrict() {
  if (state.districtPoints.length < 3) return;
  pushHistory();
  const border = [...state.districtPoints];
  // 自动闭合
  if (!(border[0].x === border[border.length - 1].x && border[0].z === border[border.length - 1].z)) {
    border.push({ x: border[0].x, z: border[0].z });
  }
  const name = state.districtName || "区域_" + (state.savedDistricts.length + 1);
  state.savedDistricts.push({
    name, type: "district", border, labelPos: null
  });
  state.districtPoints = [];
  state.districtName = "";
  refreshAll();
  showStatus("区域已保存", "success");
}

// 建筑闭合：自动补全正交边，保存建筑
function finalizeBuilding(pts) {
  if (pts.length < 3) return;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const cdx = Math.abs(last.x - first.x);
  const cdz = Math.abs(last.z - first.z);

  // 闭合边为对角线时，插入中间正交点补齐缺口
  let border;
  if (cdx > 0.1 && cdz > 0.1 && pts.length >= 2) {
    const prev = pts[pts.length - 2];
    const ledx = Math.abs(last.x - prev.x);
    const ledz = Math.abs(last.z - prev.z);
    if (ledx > ledz) {
      // 上一条边为水平 → 先走竖向再走横向
      border = [...pts, { x: last.x, z: first.z }, { x: first.x, z: first.z }];
    } else {
      // 上一条边为竖向 → 先走横向再走竖向
      border = [...pts, { x: first.x, z: last.z }, { x: first.x, z: first.z }];
    }
  } else if (cdx < 0.1 && cdz < 0.1) {
    // 首尾重合，无需补点
    border = [...pts];
  } else {
    // 闭合边已正交 → 直接加首点完成闭合
    border = [...pts, { x: first.x, z: first.z }];
  }

  const result = validateOrthogonalPolygon(border);
  let rects = [];
  if (result.valid) {
    rects = decomposeToRectangles(border);
  }

  pushHistory();
  state.buildingCounter++;
  const defaultName = `建筑_${state.buildingCounter}`;
  state.savedBuildings.push({
    id: "BUILDING_" + String(state.buildingCounter).padStart(3, "0"),
    name: defaultName,
    type: "GENERAL",
    org: "",
    note: "",
    district: "",
    border, rectangles: rects, places: [], labelPos: null
  });
  state.buildingPoints = [];
  state._buildingSnapX = null; state._buildingSnapZ = null; state._closeHint = false;
  refreshAll();
  openBuildingEdit(state.savedBuildings.length - 1);
  showStatus(`已保存建筑_${state.buildingCounter}`, "success");
}

function applySyncChip(connected) {
  state.gameConnected = connected === true;
  syncChipEl.textContent = connected ? "游戏同步: 已连接" : "游戏同步: 未连接";
  syncChipEl.style.background = connected ? "rgba(42,182,115,0.08)" : "rgba(236,91,86,0.08)";
  syncChipEl.style.color = connected ? "#137149" : "#a63a3a";
}

function showStatus(msg, level) {
  syncChipEl.textContent = msg;
  syncChipEl.style.background = level === "success"
    ? "rgba(42,182,115,0.08)" : "rgba(236,91,86,0.08)";
  syncChipEl.style.color = level === "success" ? "#137149" : "#a63a3a";
  setTimeout(() => {
    // 恢复“上一次已知的连接状态”，而不是无条件宣称未连接：
    // checkSync 每 30 秒才刷新一次，无条件置红会让芯片在每次操作后谎报约 27 秒。
    applySyncChip(state.gameConnected === true);
  }, 3000);
}

function clearDistrict() {
  state.districtPoints = [];
  state.districtName = "";
  draw();
}

/** 收费区：显示自动识别出的"某某高速"（判断标准 = 该收费区内的节点属于哪一条路线）。 */
function syncDistrictTollInfo() {
  const row = document.getElementById("depTollInfoRow");
  const box = document.getElementById("depTollInfo");
  if (!row || !box) return;
  const typeValue = document.getElementById("depType").value;
  const idx = districtEditPopup._editIdx;
  const d = idx >= 0 ? state.savedDistricts[idx] : null;
  const isToll = typeValue === "toll";
  row.style.display = isToll ? "" : "none";
  if (!isToll || !d) return;
  const roadName = tollZoneRoadName(d);
  box.textContent = roadName
    ? roadName + "（区域内节点属于该路线）"
    : "未识别到路线：区域内还没有道路节点";
  box.style.color = roadName ? "#8a6a10" : "var(--muted)";
}

function openDistrictEdit(idx) {
  const d = state.savedDistricts[idx];
  if (!d) return;
  document.getElementById("depName").value = d.name || "";
  document.getElementById("depType").value = d.type || "district";
  districtEditPopup.style.display = "flex";
  districtEditPopup._editIdx = idx;
  syncDistrictTollInfo();
}

function closeDistrictEdit() {
  districtEditPopup.style.display = "none";
  districtEditPopup._editIdx = -1;
}

document.getElementById("depSave").addEventListener("click", () => {
  const idx = districtEditPopup._editIdx;
  if (idx >= 0 && idx < state.savedDistricts.length) {
    pushHistory();
    state.savedDistricts[idx].name = document.getElementById("depName").value;
    state.savedDistricts[idx].type = document.getElementById("depType").value;
  }
  closeDistrictEdit();
  draw();
});

document.getElementById("depDelete").addEventListener("click", () => {
  const idx = districtEditPopup._editIdx;
  if (idx >= 0 && idx < state.savedDistricts.length) {
    try {
      pushHistory();
      state.savedDistricts.splice(idx, 1);
    } catch (error) {
      // 以前这里一旦抛错就是"点了删除毫无反应"，现在直接说明原因
      showStatus("删除区域失败：" + (error && error.message ? error.message : error), "error");
      return;
    }
  }
  closeDistrictEdit();
  refreshAll();
  showStatus("区域已删除", "success");
});

document.getElementById("depType").addEventListener("change", syncDistrictTollInfo);

document.getElementById("depCancel").addEventListener("click", closeDistrictEdit);

/** 区域绘制层级：城市 0（最底）→ 城区 1 → 收费区 2（最上），重叠时更具体的区域在上。 */
function districtDrawRank(type) {
  if (type === "city") return 0;
  if (type === "toll") return 2;
  return 1;
}

function drawSavedDistricts() {
  state.districtLabelBoxes = [];
  // 城市先绘制（底层），城区其次，收费区最后（顶层）
  const sorted = [...state.savedDistricts].sort((a, b) =>
    districtDrawRank(a.type) - districtDrawRank(b.type));
  sorted.forEach((d, sortedIdx) => {
    const di = state.savedDistricts.indexOf(d);
    if (!d.border || d.border.length < 3) return;
    ctx.beginPath();
    const sp0 = toScreen(d.border[0].x, d.border[0].z);
    ctx.moveTo(sp0.x, sp0.y);
    for (let i = 1; i < d.border.length; i++) {
      const sp = toScreen(d.border[i].x, d.border[i].z);
      ctx.lineTo(sp.x, sp.y);
    }
    ctx.closePath();
    const isCity = d.type === "city";
    const isToll = d.type === "toll";
    // 城区=淡绿色，城市=淡蓝色，收费区=淡黄色（透明度与城区保持一致）
    if (isCity) {
      ctx.fillStyle = "rgba(52,152,219,0.08)";
      ctx.fill();
      ctx.strokeStyle = "rgba(52,152,219,0.25)";
    } else if (isToll) {
      ctx.fillStyle = "rgba(247,220,111,0.1)";
      ctx.fill();
      ctx.strokeStyle = "rgba(247,220,111,0.3)";
    } else {
      ctx.fillStyle = "rgba(46,204,113,0.1)";
      ctx.fill();
      ctx.strokeStyle = "rgba(46,204,113,0.3)";
    }
    ctx.lineWidth = zoomPx(1);
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 标签
    if (d.name) {
      let cx = 0, cz = 0;
      if (d.labelPos) { cx = d.labelPos.x; cz = d.labelPos.z; }
      else {
        cx = d.border.reduce((s, p) => s + p.x, 0) / d.border.length;
        cz = d.border.reduce((s, p) => s + p.z, 0) / d.border.length;
      }
      const sp = toScreen(cx, cz);
      ctx.font = "bold 10px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tw = ctx.measureText(d.name).width + 8;
      const th = 14;
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.strokeStyle = isCity ? "rgba(52,152,219,0.3)" : (isToll ? "rgba(247,220,111,0.35)" : "rgba(46,204,113,0.3)");
      ctx.lineWidth = zoomPx(1);
      ctx.strokeRect(sp.x - tw / 2, sp.y - th / 2, tw, th);
      ctx.fillStyle = isCity ? "#2c7abd" : (isToll ? "#8a6a10" : "#1d8c4f");
      ctx.fillText(d.name, sp.x, sp.y);
      state.districtLabelBoxes.push({
        districtIdx: di, x: sp.x - tw / 2, y: sp.y - th / 2, w: tw, h: th
      });
    }
  });
}

function drawDistrictLabels() {
  // 已在 drawSavedDistricts 中绘制
}

function pointInPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, zi = polygon[i].z;
    const xj = polygon[j].x, zj = polygon[j].z;
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function hitSavedDistrictIdx(wx, wz) {
  for (let i = state.savedDistricts.length - 1; i >= 0; i--) {
    const d = state.savedDistricts[i];
    if (d.border && pointInPolygon(wx, wz, d.border)) return i;
  }
  // 也检测标签
  for (const box of state.districtLabelBoxes) {
    const wp = toWorld(box.x + box.w / 2, box.y + box.h / 2);
    if (Math.abs(wx - wp.x) < 5 && Math.abs(wz - wp.z) < 5) return box.districtIdx;
  }
  return -1;
}

/** 删除模式专用：区域只在点击它的"名称标签"（画布上显示的"区域1"那块字）时命中。
 *  点区域内部任意位置不删除。未命名区域没有标签，退回按内部命中，避免出现删不掉的区域。 */
function hitDistrictLabelIdx(sx, sy) {
  for (const box of state.districtLabelBoxes) {
    if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
      return box.districtIdx;
    }
  }
  return -1;
}

function pickDistrictForDelete(sx, sy, wx, wz) {
  const labelIdx = hitDistrictLabelIdx(sx, sy);
  if (labelIdx >= 0) return labelIdx;
  const innerIdx = hitSavedDistrictIdx(wx, wz);
  if (innerIdx >= 0 && !(state.savedDistricts[innerIdx] || {}).name) return innerIdx;
  return -1;
}

/** 收费区自动识别：判断标准 = 落在该收费区内的节点属于哪一条路线。
 *  取这些道路中等级最高的一条作为"某某高速"。
 *  这里刻意不限定当前图层——否则识别结果会随正在查看的图层变化。 */
function tollZoneRoadName(district) {
  if (!district || !Array.isArray(district.border) || district.border.length < 3) return "";
  const rankOf = { LANE: 0, REGULAR_ROAD: 1, STRATEGIC_ROUTE: 2, EXPRESSWAY: 3, HIGHWAY: 4 };
  const candidates = state.roads.filter(road =>
    Array.isArray(road.pointIndices) && road.pointIndices.some(index => {
      const node = state.nodes[index];
      return node && pointInPolygon(node.x, node.z, district.border);
    }));
  if (candidates.length === 0) return "";
  let best = candidates[0];
  candidates.forEach(road => {
    if ((rankOf[road.level] ?? 1) > (rankOf[best.level] ?? 1)) best = road;
  });
  return best.name || best.roadId || "";
}

// ============================================================
//  第13区：建筑绘制 & 验证
// ============================================================
function drawBuildingPolygon() {
  if (state.buildingPoints.length < 1) return;
  const pts = [...state.buildingPoints];
  // 绘制已有点之间的边
  if (pts.length >= 2) {
    ctx.beginPath();
    const sp0 = toScreen(pts[0].x, pts[0].z);
    ctx.moveTo(sp0.x, sp0.y);
    for (let i = 1; i < pts.length; i++) {
      const sp = toScreen(pts[i].x, pts[i].z);
      ctx.lineTo(sp.x, sp.y);
    }
    if (pts.length > 2) ctx.closePath();
    ctx.fillStyle = "rgba(66,72,85,0.08)";
    ctx.fill();
    ctx.strokeStyle = "rgba(66,72,85,0.5)";
    ctx.lineWidth = zoomPx(3);
    ctx.setLineDash([6, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 从最后一个点到鼠标光标的引导虚线（加粗）
  const lastPt = pts[pts.length - 1];
  const snapX = state._buildingSnapX != null ? state._buildingSnapX : (toWorld(state.mouseSX, state.mouseSY)).x;
  const snapZ = state._buildingSnapZ != null ? state._buildingSnapZ : (toWorld(state.mouseSX, state.mouseSY)).z;
  const lpSp = toScreen(lastPt.x, lastPt.z);
  const csSp = toScreen(snapX, snapZ);
  ctx.strokeStyle = "rgba(100,110,130,0.55)";
  ctx.lineWidth = zoomPx(2.5);
  ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(lpSp.x, lpSp.y); ctx.lineTo(csSp.x, csSp.y); ctx.stroke();
  ctx.setLineDash([]);
  // 光标位置预览点
  ctx.fillStyle = "rgba(100,110,130,0.5)";
  ctx.beginPath(); ctx.arc(csSp.x, csSp.y, zoomPx(3), 0, Math.PI * 2); ctx.fill();
  pts.forEach((p, i) => {
    const sp = toScreen(p.x, p.z);
    // 首点高亮：闭合目标指示器
    if (i === 0 && state._closeHint && pts.length >= 2) {
      // 外圈脉冲环
      ctx.strokeStyle = "rgba(42,182,115,0.7)";
      ctx.lineWidth = zoomPx(2.5);
      ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(8), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // 实心内圈
      ctx.fillStyle = "#2ab673";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(5), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = zoomPx(2);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, zoomPx(5), 0, Math.PI * 2); ctx.stroke();
    } else {
      ctx.fillStyle = i === 0 ? "#1e8c5a" : "#2ab673";
      ctx.beginPath(); ctx.arc(sp.x, sp.y, i === 0 ? 5 : 4, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function drawSavedBuildings() {
  state.buildingLabelBoxes = [];
  state.savedBuildings.forEach((b, bi) => {
    // 优先用分解后的矩形绘制，为空时回退到 border 多边形
    if (b.rectangles && b.rectangles.length > 0) {
      b.rectangles.forEach(rect => {
        const sp1 = toScreen(rect.x1, rect.z1), sp2 = toScreen(rect.x2, rect.z2);
        const sx = Math.min(sp1.x, sp2.x), sy = Math.min(sp1.y, sp2.y);
        const sw = Math.abs(sp2.x - sp1.x), sh = Math.abs(sp2.y - sp1.y);
        ctx.fillStyle = "rgba(66,72,85,0.18)";
        ctx.fillRect(sx, sy, sw, sh);
        ctx.strokeStyle = "rgba(66,72,85,0.4)";
        ctx.lineWidth = zoomPx(1.5);
        ctx.strokeRect(sx, sy, sw, sh);
      });
    } else if (b.border && b.border.length >= 2) {
      // 矩形分解失败时，直接用原始 border 多边形绘制
      ctx.beginPath();
      const sp0 = toScreen(b.border[0].x, b.border[0].z);
      ctx.moveTo(sp0.x, sp0.y);
      for (let i = 1; i < b.border.length; i++) {
        const sp = toScreen(b.border[i].x, b.border[i].z);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.closePath();
      ctx.fillStyle = "rgba(66,72,85,0.15)";
      ctx.fill();
      ctx.strokeStyle = "rgba(66,72,85,0.4)";
      ctx.lineWidth = zoomPx(1.5);
      ctx.stroke();
    } else {
      return;
    }

    // 场所图标
    if (b.places && b.places.length > 0) {
      b.places.forEach((m, mi) => {
        const sp = toScreen(m.pos.x, m.pos.z);
        const placeInfo = placeTypeInfo(m.type || "GENERAL");
        ctx.fillStyle = "rgba(244,179,33,0.7)";
        ctx.font = "14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(placeInfo.icon, sp.x, sp.y);
        if (m.name) {
          ctx.fillStyle = "#333";
          ctx.font = "9px sans-serif";
          ctx.fillText(m.name, sp.x, sp.y + 14);
        }
      });
    }

    // 建筑标签（支持多行：名称 + 单位）
    if (b.name) {
      let cx = 0, cz = 0;
      if (b.rectangles && b.rectangles.length > 0) {
        cx = (b.rectangles[0].x1 + b.rectangles[0].x2) / 2;
        cz = (b.rectangles[0].z1 + b.rectangles[0].z2) / 2;
      } else if (b.border && b.border.length > 0) {
        let sx = 0, sz = 0;
        b.border.forEach(p => { sx += p.x; sz += p.z; });
        cx = sx / b.border.length;
        cz = sz / b.border.length;
      }
      if (b.labelPos) { cx = b.labelPos.x; cz = b.labelPos.z; }
      const sp = toScreen(cx, cz);
      const buildingInfo = buildingTypeInfo(b.type || "GENERAL");
      const lines = [`${buildingInfo.icon} ${b.name}`];
      if (b.org) lines.push(b.org);

      ctx.font = "bold 10px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let maxW = 0;
      lines.forEach(l => { const w = ctx.measureText(l).width; if (w > maxW) maxW = w; });
      const tw = maxW + 8;
      const th = 14 * lines.length + 4;
      const boxX = sp.x - tw / 2, boxY = sp.y - th / 2;

      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(boxX, boxY, tw, th);
      ctx.strokeStyle = "rgba(42,182,115,0.3)";
      ctx.lineWidth = zoomPx(1);
      ctx.strokeRect(boxX, boxY, tw, th);

      lines.forEach((line, li) => {
        ctx.fillStyle = li === 0 ? "#2ab673" : "#66768b";
        ctx.font = li === 0
          ? "bold 11px 'PingFang SC','Microsoft YaHei',sans-serif"
          : "10px 'PingFang SC','Microsoft YaHei',sans-serif";
        ctx.fillText(line, sp.x, boxY + 8 + li * 14);
      });
      state.buildingLabelBoxes.push({
        buildingIdx: bi, x: boxX, y: boxY, w: tw, h: th
      });
    }
  });
}

function drawBuildingLabels() {
  // 已在 drawSavedBuildings 中绘制
}

function validateOrthogonalPolygon(pts) {
  if (pts.length < 4) return { valid: false, reason: "至少需要4个顶点" };
  // 检查所有边是水平或垂直的
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = Math.abs(a.x - b.x), dz = Math.abs(a.z - b.z);
    if (dx > 0.1 && dz > 0.1) {
      return { valid: false, reason: `边 ${i + 1} 不是水平或垂直的` };
    }
  }
  // 检查不自相交（简化为检查相邻边不共线反向）
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length];
    const abx = b.x - a.x, abz = b.z - a.z;
    const bcx = c.x - b.x, bcz = c.z - b.z;
    if (abx === 0 && bcx === 0) return { valid: false, reason: `顶点 ${(i + 2) % pts.length} 导致连续共线` };
    if (abz === 0 && bcz === 0) return { valid: false, reason: `顶点 ${(i + 2) % pts.length} 导致连续共线` };
  }
  return { valid: true };
}

function decomposeToRectangles(border) {
  // 将正交多边形分解为矩形
  const rects = [];
  const n = border.length;
  // 扫描水平边
  const hEdges = [];
  for (let i = 0; i < n; i++) {
    const a = border[i], b = border[(i + 1) % n];
    if (Math.abs(a.z - b.z) < 0.1) {
      hEdges.push({ x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), z: a.z, dir: b.x > a.x ? 1 : -1 });
    }
  }
  if (hEdges.length < 4) return rects;

  hEdges.sort((a, b) => a.z - b.z);
  const uniqueZ = [...new Set(hEdges.map(e => e.z))].sort((a, b) => a - b);

  for (let i = 0; i < uniqueZ.length - 1; i++) {
    const zBot = uniqueZ[i], zTop = uniqueZ[i + 1];
    const intervals = [];
    hEdges.filter(e => e.z === zBot || e.z === zTop).forEach(e => {
      intervals.push({ x: e.x1, type: "start" }, { x: e.x2, type: "end" });
    });
    intervals.sort((a, b) => a.x - b.x);

    let depth = 0, start = 0;
    for (const int of intervals) {
      if (int.type === "start") {
        if (depth === 0) start = int.x;
        depth++;
      } else {
        depth--;
        if (depth === 0) {
          const w = int.x - start;
          if (w > 0.1) rects.push({ x1: start, z1: zBot, x2: int.x, z2: zTop });
        }
      }
    }
  }
  return rects;
}

function hitSavedBuildingIdx(wx, wz) {
  for (let i = state.savedBuildings.length - 1; i >= 0; i--) {
    const b = state.savedBuildings[i];
    // 优先检测矩形
    if (b.rectangles && b.rectangles.length > 0) {
      for (const rect of b.rectangles) {
        const x1 = Math.min(rect.x1, rect.x2), x2 = Math.max(rect.x1, rect.x2);
        const z1 = Math.min(rect.z1, rect.z2), z2 = Math.max(rect.z1, rect.z2);
        if (wx >= x1 && wx <= x2 && wz >= z1 && wz <= z2) return i;
      }
    } else if (b.border && b.border.length >= 3) {
      // 矩形分解失败时回退到 border 多边形检测
      if (pointInPolygon(wx, wz, b.border)) return i;
    }
  }
  // 检测标签
  for (const box of state.buildingLabelBoxes) {
    const wp = toWorld(box.x + box.w / 2, box.y + box.h / 2);
    if (Math.abs(wx - wp.x) < 3 && Math.abs(wz - wp.z) < 3) return box.buildingIdx;
  }
  return -1;
}

/** 屏幕坐标检测场所命中，返回 { bi, mi } 或 null */
function hitSavedMerchant(sx, sy) {
  for (let bi = state.savedBuildings.length - 1; bi >= 0; bi--) {
    const b = state.savedBuildings[bi];
    if (!b.places || b.places.length === 0) continue;
    for (let mi = 0; mi < b.places.length; mi++) {
      const m = b.places[mi];
      const sp = toScreen(m.pos.x, m.pos.z);
      if (Math.hypot(sx - sp.x, sy - sp.y) < 18) {
        return { bi, mi };
      }
    }
  }
  return null;
}

// ============================================================
//  第14区：API & 游戏同步
// ============================================================
function detectApiBase() {
  if (window.location.protocol === "http:" || window.location.protocol === "https:") {
    return window.location.origin;
  }
  return "";
}

function apiFetch(path, options) {
  const headers = { "Cache-Control": "no-store", ...(options?.headers || {}) };
  return fetch(state.apiBase + path, { ...options, headers });
}

async function authRequest(path, body) {
  const response = await apiFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "请求失败");
  return data;
}

async function renderAccountSettings() {
  document.querySelectorAll(".admin-only").forEach(element => { element.hidden = !currentUser?.admin; });
  const box = document.getElementById("accountSettings");
  const accountType = currentUser.authProvider === "xenforo" ? "论坛账户" : "测试账户";
  box.innerHTML = `<div class="account-card"><strong>${escapeHtml(currentUser.username)}${currentUser.admin ? " · 管理员" : ""}</strong><span class="approval-meta">${accountType}</span><button id="logoutBtn" class="ghost-btn">退出登录</button></div>`;
  box.querySelector("#logoutBtn").onclick = async () => { await authRequest("/api/auth/logout"); location.reload(); };
  await renderApprovals();
  if (currentUser.admin) await renderAuditLog();
}

async function renderAuditLog() {
  if (!currentUser?.admin) return;
  const box = document.getElementById("auditLog");
  const response = await apiFetch("/api/auth/audit");
  if (!response.ok) { box.innerHTML = `<div class="settings-empty">日志读取失败</div>`; return; }
  const entries = await response.json();
  box.innerHTML = entries.length ? entries.map(entry => `<div class="audit-entry"><strong>${escapeHtml(entry.actor || "-")}</strong> · ${escapeHtml(entry.action || "操作")}${entry.target ? ` · ${escapeHtml(entry.target)}` : ""}<time>${new Date(entry.time).toLocaleString("zh-CN")}</time></div>`).join("") : `<div class="settings-empty">暂无操作日志</div>`;
}

async function renderApprovals() {
  const box = document.getElementById("approvalSettings");
  if (!currentUser?.admin) { box.innerHTML = ""; return; }
  await loadSlotsFromMod();
  const pending = state.saveSlots.filter(slot => slot.status === "PENDING");
  box.innerHTML = `<h3>待审核上传</h3><div class="approval-feedback" id="approvalFeedback" aria-live="polite"></div>` + (pending.length ? pending.map(slot => `<div class="approval-card"><strong>${escapeHtml(slot.name || "未命名存档")}</strong><div class="approval-meta">${escapeHtml(slot.editor || "-")} · ${new Date(slot.uploadedAt || slot.time).toLocaleString("zh-CN")}</div><div class="approval-actions"><button class="approval-open ghost-btn" data-id="${escapeHtml(slot.id)}">打开</button><button class="approval-accept primary-btn" data-id="${escapeHtml(slot.id)}">同意审批</button></div></div>`).join("") : `<div class="settings-empty">暂无待审核上传</div>`);
  box.querySelectorAll(".approval-open").forEach(button => button.onclick = () => {
    const slot = findSlotById(button.dataset.id);
    if (slot) { loadSaveSlot(slot); closeSettingsMenu(); }
  });
  box.querySelectorAll(".approval-accept").forEach(button => button.onclick = async () => {
    const feedback = box.querySelector("#approvalFeedback");
    button.disabled = true;
    button.textContent = "审批中...";
    feedback.className = "approval-feedback pending";
    feedback.textContent = "正在提交审批，请稍候";
    try {
      const response = await apiFetch(`/api/saves/${encodeURIComponent(button.dataset.id)}/approve`, { method: "PUT" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `审批失败（HTTP ${response.status}）`);
      showStatus("审批成功，存档已发布", "success");
      await loadSlotsFromMod();
      renderSaveSlots();
      await renderApprovals();
      const nextFeedback = document.getElementById("approvalFeedback");
      if (nextFeedback) {
        nextFeedback.className = "approval-feedback success";
        nextFeedback.textContent = "✓ 审批成功，其他玩家现在可以看到该存档";
      }
    } catch (error) {
      button.disabled = false;
      button.textContent = "重新审批";
      feedback.className = "approval-feedback error";
      feedback.textContent = error.message;
      showStatus(error.message, "error");
    }
  });
}

async function requireLogin() {
  const overlay = document.getElementById("authOverlay");
  const errorBox = document.getElementById("authError");
  const forumButton = document.getElementById("authForumLogin");
  const finish = async request => { try { currentUser = await request(); overlay.style.display = "none"; await renderAccountSettings(); } catch (error) { errorBox.textContent = error.message; } };
  // 先把"跳过（测试）"按钮挂上：不做任何网络等待。
  // 否则服务慢或网络卡时，按钮在几秒内点了都没反应，看起来就像坏了。
  // TEST ONLY: remove this button and endpoint before production use.
  document.getElementById("authSkip").onclick = () => finish(() => authRequest("/api/auth/skip"));

  // 再探测能否访问到游戏服务：用 file:// 直接打开本页面时，浏览器会以 Origin: null
  // 发请求，服务端安全策略一律 403，表现出来就是“点跳过登录没反应”。这里给出
  // 可执行的指引，而不是一句笼统的失败提示。
  if (!await tryPing()) {
    errorBox.textContent = window.location.protocol === "file:"
      ? "当前是以本地文件方式打开的，浏览器会拒绝访问游戏接口。请改用当前页面地址打开本页面。"
      : "连接不到游戏网页服务。请确认游戏正在运行，并通过当前页面地址打开本页面。";
  }
  const me = await apiFetch("/api/auth/me").then(response => response.json()).catch(() => ({}));
  if (me.authenticated) { currentUser = me; overlay.style.display = "none"; await renderAccountSettings(); return; }
  const forumConfig = await apiFetch("/api/auth/forum/config").then(response => response.json()).catch(() => ({}));
  if (forumConfig.enabled && forumConfig.loginUrl) {
    forumButton.disabled = false;
    forumButton.title = "通过 DoCraft 论坛账户登录";
    forumButton.textContent = "使用 DoCraft 论坛账号登录";
    forumButton.onclick = () => { window.location.assign(forumConfig.loginUrl); };
  }
  await new Promise(resolve => { const timer = setInterval(() => { if (currentUser) { clearInterval(timer); resolve(); } }, 100); });
}

function loadUiSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || "{}");
    if (typeof saved.showPlayerPosition === "boolean") {
      state.settings.showPlayerPosition = saved.showPlayerPosition;
    }
  } catch { /* 使用默认设置 */ }
  showPlayerPositionSetting.checked = state.settings.showPlayerPosition;
}

function persistUiSettings() {
  try { localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings)); }
  catch { /* 设置仍在当前页面会话内有效 */ }
}

function openSettingsMenu() { settingsOverlay.style.display = "flex"; }
function closeSettingsMenu() { settingsOverlay.style.display = "none"; }

function initSettingsMenu() {
  document.getElementById("settingsFloatBtn").addEventListener("click", openSettingsMenu);
  document.getElementById("settingsModalClose").addEventListener("click", closeSettingsMenu);
  settingsOverlay.addEventListener("click", e => { if (e.target === settingsOverlay) closeSettingsMenu(); });
  document.querySelectorAll("[data-settings-category]").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll("[data-settings-category]").forEach(el => el.classList.toggle("active", el === button));
      document.querySelectorAll("[data-settings-section]").forEach(el => {
        el.classList.toggle("active", el.dataset.settingsSection === button.dataset.settingsCategory);
      });
    });
  });
  document.getElementById("refreshAuditBtn").addEventListener("click", renderAuditLog);
  showPlayerPositionSetting.addEventListener("change", () => {
    state.settings.showPlayerPosition = showPlayerPositionSetting.checked;
    if (!state.settings.showPlayerPosition) state.playerPosition = null;
    persistUiSettings();
    pollPlayerPosition();
    draw();
  });
  window.addEventListener("storage", event => {
    if (event.key !== SETTINGS_STORAGE_KEY) return;
    loadUiSettings();
    if (!state.settings.showPlayerPosition) state.playerPosition = null;
    pollPlayerPosition();
    draw();
  });
}

async function pollPlayerPosition() {
  if (state.playerPollInFlight || !state.settings.showPlayerPosition) return;
  state.playerPollInFlight = true;
  try {
    const response = await apiFetch("/api/player");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    state.playerPosition = data.available
      && Number.isFinite(data.x) && Number.isFinite(data.z) && Number.isFinite(data.yaw)
      ? { x: data.x, y: data.y, z: data.z, yaw: data.yaw }
      : null;
    draw();
  } catch {
    if (state.playerPosition) { state.playerPosition = null; draw(); }
  } finally {
    state.playerPollInFlight = false;
  }
}

async function tryPing() {
  try {
    const r = await fetch(state.apiBase + "/api/ping", { method: "GET", signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch { return false; }
}

async function checkSync() {
  const ok = await tryPing();
  applySyncChip(ok);
  return ok;
}

async function pullRoadMeta() {
  if (state.pullInFlight) return;
  state.pullInFlight = true;
  try {
    const r = await apiFetch("/api/roadMeta");
    if (!r.ok) return;
    const data = await r.json();
    if (data.roads && Array.isArray(data.roads)) {
      data.roads.forEach(rm => {
        const road = state.roads.find(r => r.roadId === rm.id || r.name.split("|")[0] === rm.name);
        if (road) {
          if (rm.meta) road.meta = rm.meta;
          if (rm.sourcePath) road.sourcePath = rm.sourcePath;
        }
      });
    } else {
      const road = state.roads.find(r =>
        (data.sourcePath && r.sourcePath === data.sourcePath)
        || (data.roadName && r.name.split("|")[0] === data.roadName.split("|")[0]));
      if (road) {
        if (data.sourcePath) road.sourcePath = data.sourcePath;
        if (Number.isFinite(data.labelX) && Number.isFinite(data.labelZ)) {
          road.labelPos = { x: data.labelX, z: data.labelZ };
        }
      }
    }
    refreshAll();
  } catch (e) { console.error("pullRoadMeta error", e); }
  finally { state.pullInFlight = false; }
}

async function pullFromGame() {
  try {
    const r = await apiFetch("/api/pull-points");
    if (!r.ok) { showStatus("拉取失败: " + r.status, "error"); return; }
    const data = await r.json();
    parsePointsPayload(data, { replace: false });
    refreshAll();
  } catch (e) { showStatus("连接失败", "error"); }
}

async function pushToGame() {
  if (!validateAllRoadNames()) return;
  try {
    const payload = {
      roads: state.roads.map(r => ({
        name: r.name, roadId: r.roadId, pointIndices: r.pointIndices,
        closed: r.closed, level: r.level, direction: r.direction,
        tollRate: Number(r.tollRate) || 0,
        tollFee: Number(r.tollFee) || 0,
        etcEnabled: r.etcEnabled !== false,
        speed: r.speed, lanes: r.lanes, roadWidth: effectiveRoadWidth(r), labelPos: r.labelPos,
        oneWay: r.oneWay === true,
        oneWayDirection: r.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD",
        sourcePath: r.sourcePath,
        elevationLayer: roadElevationLayer(r), visible: r.visible !== false,
        labelFontSize: r.labelFontSize || 12, meta: r.meta || null
      })),
      nodes: state.nodes, connections: state.connections,
      savedDistricts: state.savedDistricts, savedBuildings: state.savedBuildings,
      buildingCounter: state.buildingCounter
    };
    const r = await apiFetch("/api/push-points", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!r.ok) { showStatus("同步失败: " + r.status, "error"); return; }
    showStatus("已同步到游戏", "success");
  } catch (e) { showStatus("连接失败", "error"); }
}

function parsePointsPayload(payload, { replace = true } = {}) {
  if (!payload) return;
  if (replace) {
    const incomingNodes = Array.isArray(payload.nodes) ? payload.nodes : [];
    const incomingRoads = Array.isArray(payload.roads) ? payload.roads : [];
    const inferredLayers = new Map();
    incomingRoads.forEach(road => {
      const layer = ELEVATION_LAYERS.includes(road.elevationLayer) ? road.elevationLayer : "GROUND";
      (road.pointIndices || []).forEach(index => {
        if (!inferredLayers.has(index)) inferredLayers.set(index, layer);
      });
    });
    state.nodes = incomingNodes.map((node, index) => node ? {
      ...node,
      elevationLayer: ELEVATION_LAYERS.includes(node.elevationLayer)
        ? node.elevationLayer : (inferredLayers.get(index) || "GROUND")
    } : null);
    state.roads = incomingRoads.map((road, index) => ({
      name: road.name || "导入道路|Imported",
      roadId: road.roadId || `IMPORT_${Date.now()}_${index}`,
      pointIndices: Array.isArray(road.pointIndices) ? [...road.pointIndices] : [],
      sourcePath: road.sourcePath || "",
      labelPos: road.labelPos ? { ...road.labelPos } : null,
      meta: road.meta || null,
      closed: !!road.closed,
      elevationLayer: ELEVATION_LAYERS.includes(road.elevationLayer) ? road.elevationLayer : "GROUND",
      level: road.level || "REGULAR_ROAD",
      // 收费字段必须在这里显式列出：本映射是逐字段白名单而非 ...road 展开，
      // 漏掉就会在读一次存档后把收费数据丢掉。
      tollRate: Number(road.tollRate) || 0,
      tollFee: Number(road.tollFee) || 0,
      etcEnabled: road.etcEnabled !== false,
      direction: road.direction || "RIGHT",
      speed: Number(road.speed) || 50,
      lanes: Number(road.lanes) || 2,
      roadWidth: Number(road.roadWidth) > 0 ? Number(road.roadWidth) : defaultRoadWidth(road.lanes),
      oneWay: road.oneWay === true,
      oneWayDirection: road.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD",
      visible: road.visible !== false,
      labelFontSize: Number(road.labelFontSize) || 12
    }));
    state.connections = Array.isArray(payload.connections)
      ? payload.connections.map(connection => ({
          ...connection,
          roadWidth: Number(connection.roadWidth) > 0
            ? Number(connection.roadWidth) : defaultRoadWidth(connection.lanes)
        })) : [];
    state.savedDistricts = Array.isArray(payload.savedDistricts)
      ? JSON.parse(JSON.stringify(payload.savedDistricts)) : [];
    state.savedBuildings = Array.isArray(payload.savedBuildings)
      ? JSON.parse(JSON.stringify(payload.savedBuildings)) : [];
    state.buildingCounter = Number(payload.buildingCounter) || 1;
    state.activeRoadIndex = -1;
    state.selectedIndex = -1;
    state.selectedNodeIndices = [];
    state.connectAnchor = -1;
    sanitizeElevationGraph();
    return;
  }

  if (payload.nodes && Array.isArray(payload.nodes)) {
    // 扫描器只增量导入独立节点，不改变现有道路索引和存档内容。
    const existingKeys = new Set(state.nodes.filter(Boolean)
      .map(n => `${n.x},${n.z},${nodeElevationLayer(n)}`));
    let added = 0;
    for (const node of payload.nodes) {
      const importedLayer = ELEVATION_LAYERS.includes(node.elevationLayer)
        ? node.elevationLayer : state.elevationLayer;
      const key = `${node.x},${node.z},${importedLayer}`;
      if (!existingKeys.has(key)) {
        state.nodes.push({ x: node.x, z: node.z, y: node.y, elevationLayer: importedLayer });
        existingKeys.add(key);
        added++;
      }
    }
    if (added > 0) showStatus(`从游戏导入 ${added} 个新节点，跳过 ${payload.nodes.length - added} 个重复`, "success");
  }
}

function ClientPathPointsManager_setStatus_simulation(msg) {
  showStatus(msg, "success");
}

// ============================================================
//  第15区：事件处理（核心交互）
// ============================================================
canvas.addEventListener("dblclick", e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  if (state.mode === "district" && state.districtPoints.length >= 2) {
    e.preventDefault();
    // 撤销双击注入的最后2个点
    if (state.districtPoints.length >= 2) state.districtPoints.splice(-2);
    saveDistrict();
    return;
  }
  if (state.mode === "building-create" && state.buildingPoints.length >= 2) {
    e.preventDefault();
    if (state.buildingPoints.length >= 2) state.buildingPoints.splice(-2);
    finalizeBuilding(state.buildingPoints);
    return;
  }
  if (state.mode === "edit" && state.toolbarSet === "road") {
    // 双击道路标签不再打开元信息（改为右键菜单）
    const hitAny = hitAnyRoadLabel(sx, sy);
    if (hitAny) {
      e.preventDefault();
      switchToRoad(hitAny.roadIdx);
      return;
    }
  }
});

canvas.addEventListener("mousedown", e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  state.dragOrigin = { x: sx, y: sy };
  state.movedDuringDrag = false;
  hideMetaPopover();

  // 关闭弹窗
  if (districtEditPopup.style.display === "flex") { closeDistrictEdit(); return; }
  if (merchantEditPopup.style.display === "flex") { hideMerchantPopup(); return; }
  if (buildingEditPopup.style.display === "flex") { closeBuildingEdit(); return; }

  if (state.mode === "pan") {
    state.dragging = true; state.dragMode = "pan";
    canvas.classList.add("dragging"); return;
  }

  if (state.toolbarSet === "road") {
    if (state.mode === "create") {
      // 创建孤立节点，不自动关联任何道路
      const wp = toWorld(sx, sy);
      const GRID_STEP = 16;
      const snappedX = Math.round(wp.x / GRID_STEP) * GRID_STEP;
      const snappedZ = Math.round(wp.z / GRID_STEP) * GRID_STEP;
      pushHistory();
      state.nodes.push({ x: snappedX, z: snappedZ, y: currentPlaneY(), elevationLayer: state.elevationLayer });
      refreshAll();
      return;
    }
    if (state.mode === "edit") {
      // 检查道路标签拖拽
      const hit = hitRoadLabel(sx, sy);
      if (hit) { state.dragging = true; state.dragMode = "label"; return; }
      // 检查区域标签
      for (const box of state.districtLabelBoxes) {
        if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
          state.dragging = true; state.dragMode = "districtLabel";
          state.dragDistrictLabelIdx = box.districtIdx; return;
        }
      }
      // 检查建筑标签
      for (const box of state.buildingLabelBoxes) {
        if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
          state.dragging = true; state.dragMode = "buildingLabel";
          state.dragBuildingLabelIdx = box.buildingIdx; return;
        }
      }
      const nodeIdx = pickPointIndex(sx, sy, 22);
      if (nodeIdx >= 0) {
        state.dragging = true; state.dragMode = "point";
        state.dragPointIndex = nodeIdx; return;
      }
      // 空白处平移
      state.dragging = true; state.dragMode = "pan";
      canvas.classList.add("dragging"); return;
    }
    if (state.mode === "connect") {
      const nodeIdx = pickNodeIndex(sx, sy, 26, state.connectAnchor);
      if (nodeIdx < 0) return;
      if (state.connectAnchor < 0) {
        state.connectAnchor = nodeIdx; updateConnectHint(); draw(); return;
      }
      // pushHistory 由 performConnect 内部统一管理（避免重复推送）
      performConnect(state.connectAnchor, nodeIdx);
      state.connectAnchor = -1; updateConnectHint(); draw();
      return;
    }
    if (state.mode === "split") {
      const nodeIdx = pickNodeIndex(sx, sy, 18);
      if (nodeIdx >= 0) splitRoadAtNode(nodeIdx);
      return;
    }
    if (state.mode === "delete") {
      // 只有两个节点的道路：点它的**名称** → 确认后直接删除整条道路（无需先分割）
      const simpleRoadLabel = hitAnyRoadLabel(sx, sy);
      if (simpleRoadLabel) {
        const simpleRoad = state.roads[simpleRoadLabel.roadIdx];
        if (simpleRoad && (simpleRoad.pointIndices || []).length === 2) {
          const simpleName = (simpleRoad.name || "未命名").split("|")[0];
          showConfirm({
            title: "删除道路",
            message: `确定删除道路「${simpleName}」吗？`,
            warning: "将同时删除这条道路的所有节点与连接"
          }).then(ok => ok
            ? showConfirm({
                title: "再次确认",
                message: `确定删除「${simpleName}」及其全部节点？`,
                warning: "此操作不可恢复"
              })
            : false
          ).then(ok2 => {
            if (!ok2) return;
            const deleted = deleteRoadAndGeometry(simpleRoadLabel.roadIdx);
            showStatus(`已删除道路「${deleted}」及其节点与连接`, "success");
          });
          return;
        }
      }
      // 优先检测节点删除（缩小碰撞半径，精准命中）
      const nodeIdx = pickNodeIndex(sx, sy, 12);
      if (nodeIdx >= 0) {
        if (roadOwnersForNode(nodeIdx).length > 1) {
          showStatus("共享路口节点不能直接删除，请先分别调整相关道路", "error");
          return;
        }
        pushHistory();
        state.roads.forEach(r => {
          if (!isCurrentLayerRoad(r)) return;
          const idx = r.pointIndices.indexOf(nodeIdx);
          if (idx >= 0) {
            r.pointIndices.splice(idx, 1);
            if (r.closed && r.pointIndices.length < 3) r.closed = false;
          }
        });
        state.connections = state.connections.filter(c =>
          !connectionTouchesLayer(c)
            || (c.a !== nodeIdx && c.b !== nodeIdx));
        state.roads.forEach(r => {
          if (isCurrentLayerRoad(r)) {
          }
        });
        state.nodes[nodeIdx] = null;
        state.roads = state.roads.filter(r => r.pointIndices.length >= 2);
        if (state.activeRoadIndex >= state.roads.length) state.activeRoadIndex = state.roads.length > 0 ? 0 : -1;
        refreshAll(); return;
      }
      // 未命中节点时检测连线删除（缩小碰撞半径）
      const connHit = pickConnectionHit(sx, sy, 12);
      if (connHit) {
        if (connHit.type === "road-segment") {
          // 只有两个节点的道路：直接点线段同样可以确认后删除整条道路
          const hitRoad = state.roads[connHit.roadIdx];
          if (hitRoad && (hitRoad.pointIndices || []).length === 2) {
            const hitName = (hitRoad.name || "未命名").split("|")[0];
            showConfirm({
              title: "删除道路",
              message: `确定删除道路「${hitName}」吗？`,
              warning: "将同时删除这条道路的所有节点与连接"
            }).then(ok => ok
              ? showConfirm({
                  title: "再次确认",
                  message: `确定删除「${hitName}」及其全部节点？`,
                  warning: "此操作不可恢复"
                })
              : false
            ).then(ok2 => {
              if (!ok2) return;
              const deleted = deleteRoadAndGeometry(connHit.roadIdx);
              showStatus(`已删除道路「${deleted}」及其节点与连接`, "success");
            });
          }
          showStatus("道路内部路段不能直接删除，请使用分割工具后分别处理道路", "error");
          return;
        } else if (connHit.type === "global-connection") {
          pushHistory();
          state.connections = state.connections.filter(c => c !== connHit.conn);
          refreshAll(); return;
        }
      }
      // 区域删除：必须点在区域的名称标签上（点区域内部任意位置不删除）
      const wpForDistrict = toWorld(sx, sy);
      const districtLabelIdx = pickDistrictForDelete(sx, sy, wpForDistrict.x, wpForDistrict.z);
      if (districtLabelIdx >= 0) {
        pushHistory();
        state.savedDistricts.splice(districtLabelIdx, 1);
        refreshAll(); return;
      }
      return;
    }
    if (state.mode === "district") {
      const wp = toWorld(sx, sy);
      // 首尾衔接检测：点击靠近首个点时闭合选区
      if (state.districtPoints.length >= 2) {
        const first = state.districtPoints[0];
        const fsp = toScreen(first.x, first.z);
        const screenDist = Math.hypot(sx - fsp.x, sy - fsp.y);
        if (screenDist < DISTRICT_CLOSE_PX) {
          // 吸附到首点位置
          state.districtPoints.push({ x: first.x, z: first.z });
          draw();
          saveDistrict();
          return;
        }
      }
      let wx = wp.x, wz = wp.z;
      if (state.districtPoints.length > 0 && state._districtSnapX != null) {
        wx = state._districtSnapX; wz = state._districtSnapZ;
      }
      state.districtPoints.push({ x: wx, z: wz });
      draw(); return;
    }
    if (state.mode === "select") {
      const nodeIdx = pickAnyPointIndex(sx, sy, 26);
      if (nodeIdx >= 0) { togglePointSelection(nodeIdx); refreshAll(); }
      return;
    }
  }

  if (state.toolbarSet === "building") {
    if (state.mode === "pan") {
      state.dragging = true; state.dragMode = "pan";
      canvas.classList.add("dragging"); return;
    }
    if (state.mode === "building-create") {
      const wp = toWorld(sx, sy);
      // 首尾衔接检测：点击靠近首点时闭合建筑
      if (state.buildingPoints.length >= 2) {
        const first = state.buildingPoints[0];
        const fsp = toScreen(first.x, first.z);
        const screenDist = Math.hypot(sx - fsp.x, sy - fsp.y);
        if (screenDist < BUILDING_CLOSE_PX) {
          finalizeBuilding(state.buildingPoints);
          return;
        }
      }
      let wx = wp.x, wz = wp.z;
      if (state.buildingPoints.length > 0 && state._buildingSnapX != null) {
        wx = state._buildingSnapX; wz = state._buildingSnapZ;
      }
      state.buildingPoints.push({ x: wx, z: wz });
      draw(); return;
    }
    if (state.mode === "edit") {
      for (const box of state.districtLabelBoxes) {
        if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
          state.dragging = true; state.dragMode = "districtLabel";
          state.dragDistrictLabelIdx = box.districtIdx; return;
        }
      }
      for (const box of state.buildingLabelBoxes) {
        if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
          state.dragging = true; state.dragMode = "buildingLabel";
          state.dragBuildingLabelIdx = box.buildingIdx; return;
        }
      }
      // 场所拖拽
      for (let bi = 0; bi < state.savedBuildings.length; bi++) {
        const b = state.savedBuildings[bi];
        if (!b.places) continue;
        for (let mi = 0; mi < b.places.length; mi++) {
          const m = b.places[mi];
          const sp = toScreen(m.pos.x, m.pos.z);
          if (Math.abs(sx - sp.x) < 10 && Math.abs(sy - sp.y) < 10) {
            state.dragging = true; state.dragMode = "merchant";
            state.dragMerchantBIdx = bi; state.dragMerchantMIdx = mi; return;
          }
        }
      }
      state.dragging = true; state.dragMode = "pan";
      canvas.classList.add("dragging"); return;
    }
    if (state.mode === "building-delete") {
      const wp = toWorld(sx, sy);
      const bi = hitSavedBuildingIdx(wp.x, wp.z);
      if (bi >= 0) {
        // 检查是否点击场所
        const b = state.savedBuildings[bi];
        if (b.places) {
          for (let mi = 0; mi < b.places.length; mi++) {
            const m = b.places[mi];
            const d = distance2D(wp, m.pos);
            if (d < 3) {
              pushHistory(); b.places.splice(mi, 1); refreshAll(); return;
            }
          }
        }
        pushHistory(); state.savedBuildings.splice(bi, 1); refreshAll(); return;
      }
      const di = pickDistrictForDelete(sx, sy, wp.x, wp.z);
      if (di >= 0) { pushHistory(); state.savedDistricts.splice(di, 1); refreshAll(); return; }
      return;
    }
    if (state.mode === "building-merchant") {
      const wp = toWorld(sx, sy);
      const bi = hitSavedBuildingIdx(wp.x, wp.z);
      if (bi >= 0) {
        const b = state.savedBuildings[bi];
        if (!b.places) b.places = [];
        const mi = b.places.length;
        pushHistory();
        b.places.push({ name: "新场所", type: "GENERAL", org: "", pos: { x: wp.x, z: wp.z } });
        // 打开场所编辑弹窗
        state.editingMerchantBIdx = bi;
        state.editingMerchantMIdx = mi;
        const m = b.places[mi];
        document.getElementById("mepName").value = m.name || "";
        document.getElementById("mepOrg").value = m.org || "";
        populatePlaceTypeSelect(b.type || "GENERAL", m.type || "GENERAL");
        merchantEditPopup.style.display = "flex";
        refreshAll(); return;
      }
      return;
    }
  }
});

canvas.addEventListener("mousemove", e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  state.mouseSX = sx; state.mouseSY = sy;
  const wp = toWorld(sx, sy);
  coordTextEl.textContent = "MC 坐标: (" + wp.x.toFixed(1) + ", " + wp.z.toFixed(1) + ")";
  zoomTextEl.textContent = "缩放: " + state.view.scale.toFixed(2) + "x · " + EDITOR_BUILD
    + (window.__pmcAssetStale ? " · 有新版本，请 Ctrl+F5" : "");

  // 建筑 EDA 辅助线 + 首点吸附检测
  if (state.toolbarSet === "building" && state.mode === "building-create" && state.buildingPoints.length > 0) {
    const lp = state.buildingPoints[state.buildingPoints.length - 1];
    // 首点接近检测：优先吸附到首点
    if (state.buildingPoints.length >= 2) {
      const first = state.buildingPoints[0];
      const fsp = toScreen(first.x, first.z);
      const distToFirst = Math.hypot(sx - fsp.x, sy - fsp.y);
      if (distToFirst < BUILDING_CLOSE_PX) {
        state._buildingSnapX = first.x;
        state._buildingSnapZ = first.z;
        state._closeHint = true; // 通知渲染层高亮首点
        draw(); return;
      }
    }
    state._closeHint = false;
    let snapX = wp.x, snapZ = wp.z;
    if (Math.abs(wp.x - lp.x) < Math.abs(wp.z - lp.z)) { snapX = lp.x; }
    else { snapZ = lp.z; }
    state._buildingSnapX = snapX; state._buildingSnapZ = snapZ;
  }

  // 城区 EDA 辅助线 + 首点吸附检测（仿照建筑逻辑）
  if (state.mode === "district" && state.districtPoints.length > 0) {
    const lp = state.districtPoints[state.districtPoints.length - 1];
    if (state.districtPoints.length >= 2) {
      const first = state.districtPoints[0];
      const fsp = toScreen(first.x, first.z);
      const distToFirst = Math.hypot(sx - fsp.x, sy - fsp.y);
      if (distToFirst < DISTRICT_CLOSE_PX) {
        state._districtSnapX = first.x;
        state._districtSnapZ = first.z;
        state._closeHint = true;
        draw(); return;
      }
    }
    state._closeHint = false;
    let snapX = wp.x, snapZ = wp.z;
    if (Math.abs(wp.x - lp.x) < Math.abs(wp.z - lp.z)) { snapX = lp.x; }
    else { snapZ = lp.z; }
    state._districtSnapX = snapX; state._districtSnapZ = snapZ;
  }

  if (!state.dragging) { draw(); return; }
  if (!state.movedDuringDrag) {
    // 快照必须在改动之前拍。原先只在 mouseup 里 pushHistory，记录的是拖拽
    // 之后的状态，于是拖完第一次 Ctrl+Z 变成空操作、第二次会跳到更早的状态。
    const dragUndoable = state.dragMode === "point" || state.dragMode === "label"
      || state.dragMode === "districtLabel" || state.dragMode === "buildingLabel"
      || state.dragMode === "merchant";
    if (dragUndoable) pushHistory();
  }
  state.movedDuringDrag = true;
  const dx = sx - state.dragOrigin.x, dy = sy - state.dragOrigin.y;

  if (state.dragMode === "pan") {
    state.view.ox += dx; state.view.oy += dy;
    state.dragOrigin = { x: sx, y: sy };
    draw(); return;
  }
  if (state.dragMode === "point" && state.dragPointIndex >= 0) {
    const p = state.nodes[state.dragPointIndex];
    if (p) { p.x = wp.x; p.z = wp.z; }
    // 拖动节点会改变高速公路的长度，收费合计必须跟着实时更新
    syncSideTollField();
    draw(); return;
  }
  if (state.dragMode === "label") {
    const road = getActiveRoad();
    if (!road) return;
    road.labelPos = { x: wp.x, z: wp.z };
    draw(); return;
  }
  if (state.dragMode === "districtLabel" && state.dragDistrictLabelIdx >= 0) {
    const d = state.savedDistricts[state.dragDistrictLabelIdx];
    if (d) d.labelPos = { x: wp.x, z: wp.z };
    draw(); return;
  }
  if (state.dragMode === "buildingLabel" && state.dragBuildingLabelIdx >= 0) {
    const b = state.savedBuildings[state.dragBuildingLabelIdx];
    if (b) b.labelPos = { x: wp.x, z: wp.z };
    draw(); return;
  }
  if (state.dragMode === "merchant" && state.dragMerchantBIdx >= 0) {
    const b = state.savedBuildings[state.dragMerchantBIdx];
    if (b && b.places[state.dragMerchantMIdx]) {
      b.places[state.dragMerchantMIdx].pos = { x: wp.x, z: wp.z };
    }
    draw(); return;
  }
  draw();
});

canvas.addEventListener("mouseup", () => {
  // 拖拽的撤销快照已在 mousemove 的第一次改动之前拍好，此处不再补拍。
  state.dragging = false; state.dragMode = "";
  canvas.classList.remove("dragging");
});

canvas.addEventListener("mouseleave", () => {
  state.dragging = false; state.dragMode = "";
  canvas.classList.remove("dragging");
});

canvas.addEventListener("wheel", e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const wp = toWorld(sx, sy);
  const factor = e.deltaY < 0 ? 1.1 : 0.9;
  const newScale = Math.max(0.5, Math.min(128, state.view.scale * factor));
  // 以鼠标位置为中心缩放
  const ratio = newScale / state.view.scale;
  state.view.ox = sx - state.mapWidth / 2 - (wp.x * newScale);
  state.view.oy = sy - state.mapHeight / 2 - wp.z * newScale;
  state.view.scale = newScale;
  draw();
}, { passive: false });

document.addEventListener("contextmenu", e => {
  if (!mapWrap.contains(e.target)) { ctxMenuEl.style.display = "none"; return; }
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const wp = toWorld(sx, sy);
  const nodeIdx = pickNodeIndex(sx, sy, 26);
  // 右键命中的节点若不属于当前图层，pickNodeIndex 会返回 -1，菜单里就完全没有节点项。
  // 这里额外探一次"任意图层"，只为在菜单里说明原因，不改变可编辑范围。
  const offLayerNodeIdx = nodeIdx < 0 ? pickNodeIndexAnyLayer(sx, sy, 26) : -1;
  const transitionHit = null;   // 紫色跨层段系统已移除：右键不再出现"紫色跨层段模式"一节
  ctxMenuEl.style.display = "block";
  ctxMenuEl.style.left = e.clientX + "px";
  ctxMenuEl.style.top = e.clientY + "px";
  let html = `<div class="ctx-header">坐标 (${wp.x.toFixed(1)}, ${wp.z.toFixed(1)})</div>`;
  if (transitionHit) {
    const fromLayer = nodeElevationLayer(state.nodes[transitionHit.a]);
    const toLayer = nodeElevationLayer(state.nodes[transitionHit.b]);
    const rampAllowed = new Set([fromLayer, toLayer]).size === 2
      && [fromLayer, toLayer].includes("GROUND")
      && [fromLayer, toLayer].includes("ELEVATED");
    html += `<div class="ctx-header">紫色跨层段模式</div>`;
    html += `<div class="ctx-item" data-act="transition-general">${transitionHit.transitionMode === "RAMP" ? "○" : "✓"} 通用模式</div>`;
    html += `<div class="ctx-item${rampAllowed ? "" : " disabled"}" data-act="transition-ramp">${transitionHit.transitionMode === "RAMP" ? "✓" : "○"} 匝道模式${rampAllowed ? "" : "（仅地面↔高架）"}</div>`;
    // 所属道路：跨层连接归属"起点所属道路"，所有属性与它一致，视为该道路的延伸
    const ownerRoad = findRoadById(transitionHit.ownerRoadId || transitionHit.fromRoadId);
    const toRoad = findRoadById(transitionHit.toRoadId);
    const nameOf = (r) => r
      ? escapeHtml((r.name || "未命名").split("|")[0]) + "（" + escapeHtml(r.roadId || "") + "）"
      : "未记录";
    html += `<div class="ctx-sep"></div>`;
    html += `<div class="ctx-header">归属道路（起点道路，连接视为其延伸）</div>`;
    html += `<div class="ctx-item" style="pointer-events:none">★ ${nameOf(ownerRoad)}</div>`;
    html += `<div class="ctx-item" style="pointer-events:none">接入 ↓ ${nameOf(toRoad)}</div>`;
    html += `<div class="ctx-item" style="pointer-events:none">${escapeHtml(transitionHit.level || "—")} · ${Number(transitionHit.lanes) || 1} 车道 · 限速 ${Number(transitionHit.speed) || 30}</div>`;
    html += `<div class="ctx-item" style="pointer-events:none">${escapeHtml(transitionHit.fromLayer || "?")} → ${escapeHtml(transitionHit.toLayer || "?")}</div>`;
    html += `<div class="ctx-sep"></div>`;
  }
  // 道路标签右键
  const labelHit = hitAnyRoadLabel(sx, sy);
  if (labelHit) {
    html += `<div class="ctx-item" data-act="road-meta" data-idx="${labelHit.roadIdx}">⚙ 更改道路元信息</div>`;
  }
  // 建筑标签右键检测
  let bldgLabelHit = -1;
  for (const box of state.buildingLabelBoxes) {
    if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) {
      bldgLabelHit = box.buildingIdx; break;
    }
  }
  if (bldgLabelHit >= 0) {
    const selectedBuilding = state.savedBuildings[bldgLabelHit];
    html = `<div class="ctx-header">${buildingTypeInfo(selectedBuilding.type || "GENERAL").icon} ${escapeHtml(selectedBuilding.name || "建筑")}</div>`;
    html += `<div class="ctx-item" data-act="edit-building" data-idx="${bldgLabelHit}">📝 编辑建筑信息</div>`;
  }
  // 场所右键检测
  const merchantHit = hitSavedMerchant(sx, sy);
  if (merchantHit) {
    const mb = state.savedBuildings[merchantHit.bi];
    const mm = mb?.places?.[merchantHit.mi];
    if (mb && mm) {
      html += `<div class="ctx-sep"></div>`;
      html += `<div class="ctx-header">${placeTypeInfo(mm.type || "GENERAL").icon} ${escapeHtml(mm.name || "场所")}</div>`;
      html += `<div class="ctx-item" data-act="edit-merchant" data-bi="${merchantHit.bi}" data-mi="${merchantHit.mi}">📝 编辑场所</div>`;
    }
  }
  if (nodeIdx >= 0) {
    html += `<div class="ctx-item" data-act="set-start">🏁 设为起点 N${nodeIdx + 1}</div>`;
    html += `<div class="ctx-item" data-act="set-end">🎯 设为终点 N${nodeIdx + 1}</div>`;
    html += `<div class="ctx-item" data-act="info">ℹ 查看节点信息</div>`;
    html += `<div class="ctx-item" data-act="edit-note">📝 编辑节点信息</div>`;
  } else if (offLayerNodeIdx >= 0) {
    html += `<div class="ctx-item disabled">该节点在 ${nodeElevationLayer(state.nodes[offLayerNodeIdx])} 图层（当前为 ${state.elevationLayer}），请先切换图层</div>`;
  }
  const di = hitSavedDistrictIdx(wp.x, wp.z);
  if (di >= 0) {
    html += `<div class="ctx-sep"></div>`;
    html += `<div class="ctx-item district" data-act="edit-district" data-idx="${di}">📐 编辑区域</div>`;
  }
  // 建筑区域点击（非标签、非节点时生效）
  if (bldgLabelHit < 0 && nodeIdx < 0) {
    const bi = hitSavedBuildingIdx(wp.x, wp.z);
    if (bi >= 0) {
      html += `<div class="ctx-sep"></div>`;
      html += `<div class="ctx-item city" data-act="edit-building" data-idx="${bi}">🏢 编辑建筑</div>`;
    }
  }
  html += `<div class="ctx-sep"></div>`;
  html += `<div class="ctx-item" data-act="add-point">📍 在此添加节点</div>`;
  ctxMenuEl.innerHTML = html;

  ctxMenuEl.querySelectorAll(".ctx-item").forEach(item => {
    item.addEventListener("click", () => {
      if (item.classList.contains("disabled")) return;
      const act = item.dataset.act;
      if ((act === "transition-general" || act === "transition-ramp") && transitionHit) {
        pushHistory();
        transitionHit.transitionMode = act === "transition-ramp" ? "RAMP" : "GENERAL";
        refreshAll();
        showStatus(transitionHit.transitionMode === "RAMP" ? "跨层段已设为匝道模式" : "跨层段已设为通用模式", "success");
      } else if (act === "set-start" || act === "set-end") {
        // 导航起点/终点设置（在 map-navigation 页面中使用）
        sessionStorage.setItem(act === "set-start" ? "pmc_nav_origin" : "pmc_nav_dest",
          JSON.stringify({
            idx: nodeIdx,
            x: state.nodes[nodeIdx].x,
            y: state.nodes[nodeIdx].y,
            z: state.nodes[nodeIdx].z,
            elevationLayer: nodeElevationLayer(state.nodes[nodeIdx])
          }));
        showStatus("已设置" + (act === "set-start" ? "起点" : "终点"), "success");
      } else if (act === "info" && nodeIdx >= 0) {
        state.selectedIndex = nodeIdx;
        updateRouteInfo();
        // 信息写在左侧"路径点列表"面板里，给一句提示避免用户以为没反应
        showStatus("已显示 N" + (nodeIdx + 1) + " 的节点信息（左侧路径点列表上方）", "success");
        draw();
      } else if (act === "edit-note" && nodeIdx >= 0) {
        state.selectedIndex = nodeIdx;
        const node = state.nodes[nodeIdx];
        document.getElementById("nodeNoteY").value = node.y != null ? node.y : 64;
        document.getElementById("nodeNoteInput").value = node.note || "";
        const owners = findNodeRoadOwner(nodeIdx);
        document.getElementById("nnpRoadInfo").textContent =
          "所属道路: " + (owners.length > 0 ? formatRoadOwner(owners) : "无（孤立节点）");
        // .node-note-popup 的 CSS 只有 position:absolute，没有 left/top，而它所在的
        // .map-wrap 是 overflow:hidden 且内含整高 canvas——不显式定位就会落在画布
        // 下方被裁掉，表现就是"点了没反应"。这里按节点屏幕位置定位并夹在可视区内。
        nodeNotePopup.style.display = "flex";
        const popupW = nodeNotePopup.offsetWidth || 220;
        const popupH = nodeNotePopup.offsetHeight || 180;
        const areaW = mapWrap.clientWidth, areaH = mapWrap.clientHeight;
        const nodeScreen = toScreen(node.x, node.z);
        const maxLeft = Math.max(8, areaW - popupW - 8);
        const maxTop = Math.max(8, areaH - popupH - 8);
        nodeNotePopup.style.left = Math.round(Math.min(Math.max(8, nodeScreen.x + 18), maxLeft)) + "px";
        nodeNotePopup.style.top = Math.round(Math.min(Math.max(8, nodeScreen.y - 30), maxTop)) + "px";
      } else if (act === "edit-district") {
        openDistrictEdit(parseInt(item.dataset.idx));
      } else if (act === "edit-building") {
        openBuildingEdit(parseInt(item.dataset.idx));
      } else if (act === "edit-merchant") {
        const bi = parseInt(item.dataset.bi), mi = parseInt(item.dataset.mi);
        const b = state.savedBuildings[bi];
        if (b?.places?.[mi]) {
          state.editingMerchantBIdx = bi;
          state.editingMerchantMIdx = mi;
          document.getElementById("mepName").value = b.places[mi].name || "";
          document.getElementById("mepOrg").value = b.places[mi].org || "";
          populatePlaceTypeSelect(b.type || "GENERAL", b.places[mi].type || "GENERAL");
          merchantEditPopup.style.display = "flex";
        }
      } else if (act === "add-point") {
        pushHistory();
        // 吸附到 16 格网格，创建孤立节点
        const gs = 16;
        state.nodes.push({ x: Math.round(wp.x / gs) * gs, z: Math.round(wp.z / gs) * gs,
          elevationLayer: state.elevationLayer });
        refreshAll();
      } else if (act === "road-meta") {
        const ri = parseInt(item.dataset.idx);
        if (!isNaN(ri) && ri >= 0 && ri < state.roads.length) {
          state.activeRoadIndex = ri;
          showMetaPopoverNearRoadLabel();
          refreshAll();
        }
      }
      ctxMenuEl.style.display = "none";
    });
  });
});

document.addEventListener("click", () => { ctxMenuEl.style.display = "none"; });

document.addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
  if (e.ctrlKey && e.key === "z") { e.preventDefault(); undo(); return; }
  if (e.ctrlKey && e.key === "y") { e.preventDefault(); /* redo not supported */ return; }
  if (e.ctrlKey && e.key === "s") { e.preventDefault(); savePointsToFile(); return; }
  if (e.key === "Delete" || e.key === "Backspace") {
    if (state.mode === "delete" && state.selectedIndex >= 0) {
      e.preventDefault();
      const nodeIdx = state.selectedIndex;
      if (roadOwnersForNode(nodeIdx).length > 1) {
        showStatus("共享路口节点不能直接删除，请先分别调整相关道路", "error");
        return;
      }
      pushHistory();
      state.roads.forEach(r => {
        if (!isCurrentLayerRoad(r)) return;
        const idx = r.pointIndices.indexOf(nodeIdx);
        if (idx >= 0) {
          r.pointIndices.splice(idx, 1);
          if (r.closed && r.pointIndices.length < 3) r.closed = false;
        }
      });
      // 与鼠标删除路径保持一致：只清掉与当前层相关的连接，并清理剩余不足 2 点的道路。
      // 原先这两件事都没做，会留下画布上看不见、列表里只显示“1点”的幽灵道路；
      // 而服务端校验每条道路至少 2 点，于是之后同步与保存会全部失败且看不到原因。
      state.connections = state.connections.filter(c =>
        !connectionTouchesLayer(c)
          || (c.a !== nodeIdx && c.b !== nodeIdx));
      state.nodes[nodeIdx] = null;
      state.roads = state.roads.filter(r => r.pointIndices.length >= 2);
      if (state.activeRoadIndex >= state.roads.length) {
        state.activeRoadIndex = state.roads.length > 0 ? 0 : -1;
      }
      state.selectedIndex = -1;
      refreshAll();
    }
    return;
  }
  if (e.key === "Escape") {
    if (state.metaPopoverOpen) { hideMetaPopover(); return; }
    if (state.connectAnchor >= 0) { state.connectAnchor = -1; updateConnectHint(); draw(); return; }
    if (state.mode === "select") { state.selectedNodeIndices = []; setMode("pan"); return; }
    if (state.mode === "district") { clearDistrict(); setMode("pan"); return; }
    if (state.mode === "building-create") { state.buildingPoints = []; state._buildingSnapX = null; state._buildingSnapZ = null; state._closeHint = false; draw(); return; }
  }
  if (e.key === "+" || e.key === "=") { state.view.scale = Math.min(128, state.view.scale * 1.1); draw(); }
  if (e.key === "-") { state.view.scale = Math.max(0.5, state.view.scale * 0.9); draw(); }
  if (e.key === "f" || e.key === "F") { fitPathPoints(); }
});

// ============================================================
//  第16区：图层 & 工具栏
// ============================================================
document.getElementById("layerBase").addEventListener("change", e => { state.layers.base = e.target.checked; draw(); });
document.getElementById("layerPath").addEventListener("change", e => { state.layers.path = e.target.checked; draw(); });
document.getElementById("layerBorders").addEventListener("change", e => { state.layers.borders = e.target.checked; draw(); });
document.getElementById("layerLabels").addEventListener("change", e => { state.layers.labels = e.target.checked; draw(); });

document.getElementById("zoomIn").addEventListener("click", () => { state.view.scale = Math.min(128, state.view.scale * 1.2); draw(); });
document.getElementById("zoomOut").addEventListener("click", () => { state.view.scale = Math.max(0.5, state.view.scale * 0.8); draw(); });
document.getElementById("resetView").addEventListener("click", () => { state.view = { ox: 0, oy: 0, scale: 1.2 }; draw(); });
document.getElementById("fitBtn").addEventListener("click", fitPathPoints);

// 左侧道路元信息输入框实时绑定
const roadNameInput = document.getElementById("roadName");
const roadIdInput = document.getElementById("roadId");
const roadLevelSel = document.getElementById("roadLevel");
const roadDirectionSel = document.getElementById("roadDirection");
const roadSpeedInput = document.getElementById("roadSpeed");
const roadLanesInput = document.getElementById("roadLanes");
const roadWidthInput = document.getElementById("roadWidth");
const roadOneWayInput = document.getElementById("roadOneWay");
const roadOneWayDirectionField = document.getElementById("roadOneWayDirectionField");
const roadOneWayDirectionSelect = document.getElementById("roadOneWayDirection");
// 侧栏的收费元素与其它侧栏输入一样在第 17 区声明（引用它们的绑定在下方）
const roadTollField = document.getElementById("roadTollField");
const roadTollRateInput = document.getElementById("roadTollRate");
const roadTollSummaryEl = document.getElementById("roadTollSummary");
roadNameInput.addEventListener("input", () => {
  const road = getActiveRoad();
  if (!road || !isValidRoadName(roadNameInput.value)) return;
  road.name = roadNameInput.value;
  refreshChips();
});
roadNameInput.addEventListener("blur", () => {
  const road = getActiveRoad();
  if (!road || isValidRoadName(roadNameInput.value)) return;
  roadNameInput.value = road.name;
  showStatus("道路名称不能为空", "error");
});
roadIdInput.addEventListener("input", () => {
  const road = getActiveRoad();
  if (!road || !isValidRoadId(roadIdInput.value, road)) return;
  assignRoadId(road, roadIdInput.value);
});
roadIdInput.addEventListener("blur", () => {
  const road = getActiveRoad();
  if (!road || isValidRoadId(roadIdInput.value, road)) return;
  roadIdInput.value = road.roadId;
  showStatus("道路ID不能为空且不能重复", "error");
});
roadLevelSel.addEventListener("change", () => {
  const r = getActiveRoad(); if (!r) return;
  r.level = roadLevelSel.value;
  // 切到“高速公路”时收费行要立刻出现、把下方内容下推一行，并刷新合计
  refreshAll();
});
if (roadTollRateInput) {
  roadTollRateInput.addEventListener("input", () => {
    const r = getActiveRoad(); if (!r) return;
    r.tollRate = Math.max(0, Number(roadTollRateInput.value) || 0);
    // 只更新合计，不整表重画，避免打断输入
    syncSideTollField();
  });
} else {
  console.error("[PMC] 页面缺少 #roadTollRate（HTML 与 JS 版本可能不一致），侧栏的高速费输入已停用");
}
roadDirectionSel.addEventListener("change", () => { const r = getActiveRoad(); if (!r) return; r.direction = roadDirectionSel.value; });
roadSpeedInput.addEventListener("input", () => { const r = getActiveRoad(); if (!r) return; r.speed = parseInt(roadSpeedInput.value) || 50; });
roadLanesInput.addEventListener("input", () => {
  const r = getActiveRoad(); if (!r) return;
  setRoadLanes(r, roadLanesInput.value);
  roadWidthInput.value = effectiveRoadWidth(r);
  drawPath();
});
roadWidthInput.addEventListener("input", () => {
  const r = getActiveRoad(); if (!r) return;
  const width = Number(roadWidthInput.value);
  if (!Number.isFinite(width) || width <= 0) return;
  r.roadWidth = width;
  drawPath();
});
roadOneWayInput.addEventListener("change", () => {
  const road = getActiveRoad();
  if (!road) return;
  road.oneWay = roadOneWayInput.checked;
  refreshAll();
});
roadOneWayDirectionSelect.addEventListener("change", () => {
  const road = getActiveRoad();
  if (!road) return;
  road.oneWayDirection = roadOneWayDirectionSelect.value === "REVERSE" ? "REVERSE" : "FORWARD";
  refreshAll();
});

document.getElementById("pullFromGameBtn").addEventListener("click", pullFromGame);
// REQ-210：点“同步到客户端”先进入存档选择界面，由用户在界面里选择后再推送
document.getElementById("pushToGameBtn").addEventListener("click", openSaveModal);

document.getElementById("undoBtn").addEventListener("click", undo);
document.getElementById("buildingUndoBtn").addEventListener("click", undo);
document.getElementById("deleteAllBtn").addEventListener("click", async () => {
  const layerLabel = ELEVATION_LAYER_LABELS[state.elevationLayer];
  if (!(await showConfirm({
    title: "清空图层",
    message: `确定删除${layerLabel}图层的全部道路和节点吗？其他图层不会受到影响。`,
    warning: "清空后需重新绘制"
  }))) return;
  pushHistory();
  const removedNodes = new Set();
  state.nodes.forEach((node, index) => {
    if (node && nodeElevationLayer(node) === state.elevationLayer) removedNodes.add(index);
  });
  state.roads = state.roads.filter(road => !isCurrentLayerRoad(road));
  state.connections = state.connections.filter(connection =>
    !connectionTouchesLayer(connection));
  removedNodes.forEach(index => { state.nodes[index] = null; });
  state.activeRoadIndex = -1;
  state.selectedNodeIndices = []; state.selectedIndex = -1;
  state.connectAnchor = -1;
  refreshAll();
  // 尝试同步到游戏
  pushToGame().catch(() => {});
});

// 区域弹窗 - 已在第12区绑定
// 场所编辑弹窗
function hideMerchantPopup() { merchantEditPopup.style.display = "none"; }

// 自动检测建筑所属地区（按优先级：已保存城区 > 数据集中的区 > 数据集中的城市）
function detectBuildingDistrict(building) {
  if (!state.dataset) return "";
  // 计算建筑中心点
  let cx = 0, cz = 0;
  if (building.rectangles && building.rectangles.length > 0) {
    cx = (building.rectangles[0].x1 + building.rectangles[0].x2) / 2;
    cz = (building.rectangles[0].z1 + building.rectangles[0].z2) / 2;
  } else if (building.border && building.border.length > 0) {
    building.border.forEach(p => { cx += p.x; cz += p.z; });
    cx /= building.border.length; cz /= building.border.length;
  } else {
    return "";
  }
  const parts = [];
  // 用户自建区域
  state.savedDistricts.forEach(d => {
    if (d.border && d.border.length >= 3 && pointInPolygon(cx, cz, d.border)) {
      parts.push(d.name || "未命名区域");
    }
  });
  // 数据集区
  if (state.dataset.district && state.dataset.district.border && state.dataset.district.border.length >= 3) {
    if (pointInPolygon(cx, cz, state.dataset.district.border)) {
      parts.push(state.dataset.district.nameZh || state.dataset.district.name || "区");
    }
  }
  // 数据集城市
  if (state.dataset.city && state.dataset.city.border && state.dataset.city.border.length >= 3) {
    if (pointInPolygon(cx, cz, state.dataset.city.border)) {
      parts.push(state.dataset.city.nameZh || state.dataset.city.name || "城市");
    }
  }
  return parts.join(" · ");
}

function openBuildingEdit(idx) {
  const b = state.savedBuildings[idx];
  if (!b) return;
  document.getElementById("bepName").value = b.name || "";
  buildingTypeSelect.value = buildingTypeInfo(b.type || "GENERAL").value;
  document.getElementById("bepOrg").value = b.org || "";
  document.getElementById("bepNote").value = b.note || "";
  document.getElementById("bepDistrict").value = b.district || detectBuildingDistrict(b);
  buildingEditPopup.style.display = "flex";
  buildingEditPopup._editIdx = idx;
}

function closeBuildingEdit() {
  buildingEditPopup.style.display = "none";
  buildingEditPopup._editIdx = -1;
}
document.getElementById("mepSave").addEventListener("click", () => {
  const bi = state.editingMerchantBIdx, mi = state.editingMerchantMIdx;
  if (bi >= 0 && mi >= 0 && state.savedBuildings[bi] && state.savedBuildings[bi].places) {
    pushHistory();
    const m = state.savedBuildings[bi].places[mi];
    m.name = document.getElementById("mepName").value || m.name;
    m.type = placeTypeSelect.value || "GENERAL";
    m.org = document.getElementById("mepOrg").value || m.org;
  }
  hideMerchantPopup();
  draw();
});
document.getElementById("mepCancel").addEventListener("click", hideMerchantPopup);

// 建筑信息编辑弹窗
document.getElementById("bepSave").addEventListener("click", () => {
  const idx = buildingEditPopup._editIdx;
  if (idx >= 0 && idx < state.savedBuildings.length) {
    pushHistory();
    const b = state.savedBuildings[idx];
    b.name = document.getElementById("bepName").value || b.name;
    b.type = buildingTypeSelect.value || "GENERAL";
    b.org = document.getElementById("bepOrg").value || "";
    b.note = document.getElementById("bepNote").value || "";
    b.district = document.getElementById("bepDistrict").value || "";
  }
  closeBuildingEdit();
  draw();
});
document.getElementById("bepCancel").addEventListener("click", closeBuildingEdit);

// 节点备注弹窗
document.getElementById("nodeNoteSave").addEventListener("click", () => {
  if (state.selectedIndex < 0 || !state.nodes[state.selectedIndex]) {
    nodeNotePopup.style.display = "none"; return;
  }
  pushHistory();
  const rawY = parseInt(document.getElementById("nodeNoteY").value);
  state.nodes[state.selectedIndex].y = isNaN(rawY) ? 64 : rawY;
  state.nodes[state.selectedIndex].note = document.getElementById("nodeNoteInput").value;
  nodeNotePopup.style.display = "none";
  draw();
  updateRouteInfo();
  renderPointList();
});
document.getElementById("nodeNoteCancel").addEventListener("click", () => { nodeNotePopup.style.display = "none"; });

// ============================================================
//  第17区：保存 & 存档系统
// ============================================================
async function savePointsToFile() {
  if (!validateAllRoadNames()) return;
  const data = JSON.stringify({
    roads: state.roads, nodes: state.nodes, connections: state.connections,
    savedDistricts: state.savedDistricts, savedBuildings: state.savedBuildings,
    buildingCounter: state.buildingCounter
  }, null, 2);
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "pmc-save-" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  URL.revokeObjectURL(url);
  showStatus("已保存到本地文件", "success");
}

// 存档以模组服务端为唯一数据源。
async function loadSlotsFromMod() {
  try {
    const response = await apiFetch("/api/saves");
    if (!response.ok) throw new Error(String(response.status));
    const slots = await response.json();
    state.saveSlots = Array.isArray(slots) ? slots : [];
  } catch {
    state.saveSlots = [];
    showStatus("无法读取模组存档", "error");
  }
}

async function openSaveModal() {
  saveOverlay.style.display = "flex";
  saveModalBody.innerHTML = `<div style="text-align:center;color:var(--muted);padding:20px">正在读取模组存档...</div>`;
  await loadSlotsFromMod();
  renderSaveSlots();
}
function closeSaveModal() {
  saveOverlay.style.display = "none";
}

function renderSaveSlots() {
  // 签名：无签名的存档默认不进列表，只有打开「显示被忽略」模式才列出并标红
  const showIgnored = document.getElementById("showIgnoredSaves")?.checked === true;
  const slots = state.saveSlots.filter(s => showIgnored || Boolean(s.signature));
  saveModalBody.innerHTML = slots.length === 0
    ? `<div style="text-align:center;color:var(--muted);padding:20px">暂无存档</div>`
    : slots.map(s => {
        const d = new Date(s.time || s.createdAt || 0);
        const dateStr = d.toLocaleString("zh-CN");
        const snapshot = s.snapshot || s.data || {};
        const nodeCount = Array.isArray(snapshot.nodes) ? snapshot.nodes.filter(Boolean).length : 0;
        const statusText = s.status === "PENDING" ? "待审核" : "已审核";
        const ignored = !s.signature;
        return `<div class="save-slot${ignored ? " slot-ignored" : ""}" data-id="${escapeHtml(s.id)}">
          <div class="save-slot-info">
            <span class="save-slot-name">${escapeHtml(s.name || "未命名存档")}</span>
            <span class="save-slot-meta">${dateStr} · ${statusText} · 编辑人 ${escapeHtml(s.editor || "-")} · 总编辑 ${s.editCount || 1} 次${s.approvedBy ? ` · 审批人 ${escapeHtml(s.approvedBy)}` : ""} · ${nodeCount} 节点</span>
          </div>
          <div class="save-slot-actions">
            <button class="btn-slot-push" data-id="${escapeHtml(s.id)}">推送</button>
            <button class="btn-slot-load" data-id="${escapeHtml(s.id)}">加载</button>
            <button class="btn-slot-export" data-id="${escapeHtml(s.id)}">导出</button>
            <button class="btn-slot-delete" data-id="${escapeHtml(s.id)}">删除</button>
          </div>
        </div>`;
      }).join("");

  saveModalBody.querySelectorAll(".btn-slot-push").forEach(btn => {
    btn.addEventListener("click", () => {
      const slot = findSlotById(btn.dataset.id);
      if (!slot) return;
      loadSaveSlot(slot);   // 先把该存档装入编辑器（内部会关闭弹窗）
      pushToGame();         // 再推到游戏端
    });
  });
  saveModalBody.querySelectorAll(".btn-slot-load").forEach(btn => {
    btn.addEventListener("click", () => { const slot = findSlotById(btn.dataset.id); if (slot) loadSaveSlot(slot); });
  });
  saveModalBody.querySelectorAll(".btn-slot-export").forEach(btn => {
    btn.addEventListener("click", () => { const slot = findSlotById(btn.dataset.id); if (slot) exportSaveSlot(slot); });
  });
  saveModalBody.querySelectorAll(".btn-slot-delete").forEach(btn => {
    btn.addEventListener("click", () => deleteSaveSlot(btn.dataset.id));
  });
}

function findSlotById(id) { return state.saveSlots.find(s => s.id === id); }

async function createSaveSlot() {
  if (!validateAllRoadNames()) return;
  const count = state.saveSlots.length + 1;
  const name = prompt("存档名称", "存档" + count);
  if (!name) return;
  const nodes = state.nodes.filter(Boolean);
  const slot = {
    mapId: currentMapId,
    name,
    snapshot: {
      roads: state.roads, nodes: state.nodes, connections: state.connections,
      savedDistricts: state.savedDistricts, savedBuildings: state.savedBuildings,
      buildingCounter: state.buildingCounter
    }
  };
  try {
    const response = await apiFetch("/api/saves", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(slot)
    });
    if (!response.ok) throw new Error(String(response.status));
    const result = await response.json();
    currentMapId = result.mapId;
    await loadSlotsFromMod();
    renderSaveSlots();
    showStatus(result.status === "APPROVED"
      ? "管理员更改已自动审批并发布"
      : "已上传，等待管理员审核；本地草稿仍可继续编辑", "success");
  } catch { showStatus("模组存档保存失败", "error"); }
}

function loadSaveSlot(slot) {
  const snapshot = slot && (slot.snapshot || slot.data);
  if (!snapshot) return;
  pushHistory();
  currentMapId = slot.mapId || (slot.id ? `MAP_${slot.id}` : null);
  parsePointsPayload(snapshot);
  closeSaveModal();
  refreshAll();
  showStatus("已加载存档: " + (slot.name || ""), "success");
}

async function deleteSaveSlot(id) {
  // 局部遮蔽原生 confirm：本路径改用自绘确认窗，且需要两次确认（REQ-203）
  const confirm = showConfirm;
  if (!(await confirm({ title: "删除存档", message: "确定删除此存档？" }))) return;
  if (!(await confirm({ title: "再次确认", message: "确定删除该存档？", warning: "删除后无法恢复" }))) return;
  try {
    const response = await apiFetch("/api/saves/" + encodeURIComponent(id), { method: "DELETE" });
    if (!response.ok) throw new Error(String(response.status));
    state.saveSlots = state.saveSlots.filter(s => s.id !== id);
    renderSaveSlots();
    showStatus("模组存档已删除", "success");
  } catch { showStatus("模组存档删除失败", "error"); }
}

function exportSaveSlot(slot) {
  const data = JSON.stringify(slot, null, 2);
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = (slot.name || "export") + ".json";
  a.click();
  URL.revokeObjectURL(url);
}

document.getElementById("saveFloatBtn").addEventListener("click", openSaveModal);
document.getElementById("saveModalClose").addEventListener("click", closeSaveModal);
saveOverlay.addEventListener("click", e => { if (e.target === saveOverlay) closeSaveModal(); });
document.getElementById("saveNewSlot").addEventListener("click", createSaveSlot);
document.getElementById("importSaveFile").addEventListener("click", () => { document.getElementById("importSaveInput").click(); });
document.getElementById("importSaveInput").addEventListener("change", e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (data.data) { loadSaveSlot(data); }
      else { pushHistory(); parsePointsPayload(data); refreshAll(); showStatus("已导入", "success"); }
    } catch { showStatus("JSON 解析失败", "error"); }
  };
  reader.readAsText(file);
});

// ============================================================
//  第18区：道路导航
// ============================================================
function switchToRoad(idx) {
  if (idx < 0 || idx >= state.roads.length) return;
  if (!isCurrentLayerRoad(state.roads[idx])) return;
  if (state.activeRoadIndex === idx) return;
  state.activeRoadIndex = idx;
  refreshAll();
}

function locateRoad(idx) {
  const road = state.roads[idx];
  if (!road || !isCurrentLayerRoad(road) || road.pointIndices.length === 0) return;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  road.pointIndices.forEach(i => {
    const p = state.nodes[i]; if (!p) return;
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  });
  if (minX === Infinity) return;
  setViewport({ minX, maxX, minZ, maxZ }, 48);
  draw();
}

function findNodeRoadOwner(nodeIdx) {
  const owners = [];
  state.roads.forEach(r => {
    if (isCurrentLayerRoad(r) && r.pointIndices.includes(nodeIdx)) owners.push(r);
  });
  return owners;
}

function formatRoadOwner(roads) {
  if (roads.length === 0) return "无";
  return roads.map(r => (r.name || "").split("|")[0]).join(", ");
}

document.getElementById("createRoadSubmit").addEventListener("click", () => {
  if (state.selectedNodeIndices.length < 2) return;
  // 跨层创建道路：允许选中异层节点（各节点保留自己的图层）。
  // 由此创建的道路可同时包含地面 / 高架 / 地下段，正是"一条高速跨层"的做法，
  // 不再需要"新建道路 + 紫色跨层转换"的折中方案。
  const selected = [...state.selectedNodeIndices];
  const boundNodes = selected.filter(index => roadOwnersForNode(index).length > 0);
  const unboundNodes = selected.filter(index => roadOwnersForNode(index).length === 0);
  const ownerRoads = [...new Set(boundNodes.flatMap(index => roadOwnersForNode(index)))];

  // 全部未绑定：草稿连接存在时必须形成单链；否则严格按用户的选择顺序创建。
  if (boundNodes.length === 0) {
    const chain = orderSelectedChain(unboundNodes, unboundNodes[0]);
    if (chain.error) { showStatus(chain.error, "error"); return; }
    const name = requestRoadName();
    if (!name) return;
    pushHistory();
    const road = createEmptyRoad();
    road.name = name;
    road.pointIndices = chain.order;
    road.closed = !!chain.closed;
    removeDraftConnections(chain.drafts);
    state.roads.push(road);
    state.activeRoadIndex = state.roads.length - 1;
    state.selectedNodeIndices = [];
    refreshAll();
    showStatus(road.closed ? "检测到首尾相接，已自动创建环线道路" : "已按明确顺序创建道路", "success");
    return;
  }

  // 恰好一个已绑定端点：把一条未绑定单链并入该道路，不再要求预先连接两者。
  if (boundNodes.length === 1 && unboundNodes.length > 0) {
    const anchor = boundNodes[0];
    const owners = roadOwnersForNode(anchor);
    const rawAction = prompt("请选择操作：\n1 = 把未绑定节点并入现有道路\n2 = 使用全部选中节点创建一条新道路\n0 = 取消", "1");
    const action = String(rawAction ?? "0").trim().replace("１", "1").replace("２", "2").replace("０", "0");
    if (action === "2") {
      const chain = orderUnboundChainFromAnchor(unboundNodes, anchor);
      if (chain.error) { showStatus(chain.error, "error"); return; }
      const name = requestRoadName();
      if (!name) return;
      pushHistory();
      const newRoad = createEmptyRoad();
      newRoad.name = name;
      newRoad.pointIndices = [anchor, ...chain.order];
      removeDraftConnections(chain.drafts);
      state.roads.push(newRoad);
      state.activeRoadIndex = state.roads.length - 1;
      state.selectedNodeIndices = [];
      refreshAll();
      showStatus(`已创建新道路，并接入 ${chain.order.length} 个未绑定节点`, "success");
      return;
    }
    if (action !== "1") {
      showStatus(action === "0" ? "已取消道路合并" : "请输入 1、2 或 0", action === "0" ? "success" : "error");
      return;
    }
    let road = owners[0];
    if (owners.length > 1) {
      const lines = owners.map((candidate, index) =>
        `${index + 1} = ${(candidate.name || "").split("|")[0]}（${candidate.roadId}）`).join("\n");
      const choice = Number(prompt(`该节点属于多条道路，请选择未绑定链的归属：\n${lines}\n0 = 取消`, "0"));
      if (!Number.isInteger(choice) || choice < 1 || choice > owners.length) {
        showStatus("已取消道路合并", "success");
        return;
      }
      road = owners[choice - 1];
    }
    if (!road) {
      showStatus("没有找到已绑定节点所属的道路", "error");
      return;
    }
    const needsBranchSplit = !isRoadEndpoint(road, anchor);
    if (needsBranchSplit && road.closed) {
      showStatus("闭合道路的中间节点不能直接接入分支，请先解除闭合或手动分割", "error");
      return;
    }
    const chain = orderUnboundChainFromAnchor(unboundNodes, anchor);
    if (chain.error) { showStatus(chain.error, "error"); return; }
    pushHistory();
    if (needsBranchSplit && !splitRoadForBranch(road, anchor)) {
      showStatus("合并失败：无法在所选节点建立安全分支", "error");
      return;
    }
    if (!mergeUnboundChainIntoRoad(road, anchor, chain)) {
      showStatus("合并失败：已绑定节点必须是道路端点", "error");
      return;
    }
    state.activeRoadIndex = state.roads.indexOf(road);
    state.selectedNodeIndices = [];
    refreshAll();
    showStatus(`已把 ${chain.order.length} 个未绑定节点安全并入 ${(road.name || "").split("|")[0]}`
      + (needsBranchSplit ? "，中间节点已自动拆成同名连续路段" : ""), "success");
    return;
  }

  // 多道路节点与孤立节点混合选择：明确选择新连接段归属，不再因关系复杂直接拒绝。
  if (ownerRoads.length >= 2) {
    const lines = ownerRoads.map((road, index) =>
      `${index + 1} = ${roadDisplayName(road)}（${road.roadId}）`).join("\n");
    const rawChoice = prompt(
      `选中节点涉及 ${ownerRoads.length} 条道路。请选择新增连接段的归属（1-${ownerRoads.length}）：\n${lines}\n0 = 取消`, "0");
    const choice = Number(String(rawChoice ?? "0").trim()
      .replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xFEE0)));
    if (!Number.isInteger(choice) || choice < 1 || choice > ownerRoads.length) {
      showStatus(choice === 0 ? "已取消道路归属" : `请输入 1 到 ${ownerRoads.length}，或输入 0 取消`,
        choice === 0 ? "success" : "error");
      return;
    }
    pushHistory();
    const result = assignSelectedSequenceToRoad(ownerRoads[choice - 1], selected);
    if (result.error) {
      showStatus(result.error, "error");
      return;
    }
    state.activeRoadIndex = state.roads.indexOf(result.road);
    state.selectedNodeIndices = [];
    refreshAll();
    showStatus(`已将选中连接段划归 ${roadDisplayName(ownerRoads[choice - 1])}`
      + (result.branch ? "，并自动建立同名分支路段" : ""), "success");
    return;
  }

  showStatus("选择关系不唯一：自动操作已取消，未修改任何道路", "error");
});

// ============================================================
//  第19区：帮助文档
// ============================================================
const helpChapters = [
  { id: "overview", title: "概述", content: `<h2>PMC 路径编辑器概述</h2><p>游戏/网页双端道路编辑工具，用于在 Minecraft 世界中创建和管理道路网络。</p>
<h3>核心流程</h3><ol>
<li><strong>创建节点</strong>：在创建模式下点击画布生成孤立节点（自动吸附16格网格）</li>
<li><strong>选择节点</strong>：在选择模式下点击多个节点（橙色高亮）</li>
<li><strong>创建道路</strong>：点击浮动按钮<kbd>用选中点创建道路</kbd>，输入名称确认</li>
<li><strong>连接道路</strong>：同坐标端点合并为共享路口；不同坐标端点可明确划归道路或创建新道路</li>
<li><strong>同步游戏</strong>：通过左上角同步按钮推送/拉取数据</li>
</ol>` },
  { id: "modes", title: "模式与工具栏", content: `<h2>道路工具栏</h2><ul>
<li><kbd>平移</kbd> - 拖拽画布移动视图，滚轮缩放</li>
<li><kbd>创建</kbd> - 点击画布空白处创建<b>孤立节点</b>（不自动关联任何道路）</li>
<li><kbd>修改</kbd> - 拖拽节点位置、拖拽道路/区域/建筑标签；右键道路标签→更改元信息</li>
<li><kbd>连接</kbd> - 未绑定节点间创建草稿链；道路端点间创建共享路口、划归空缺路段或直接跨层相连（跨层由节点图层表达）</li>
<li><kbd>分割</kbd> - 点击道路中间节点，输入新名称后在共享节点处分成两条道路</li>
<li><kbd>删除</kbd> - 点击普通节点或草稿连接删除；正式道路路段必须先分割</li>
<li><kbd>选择</kbd> - 跨道路选择节点，选满2个后出现创建道路按钮</li>
</ul>
<h3>地标工具栏</h3><ul>
<li><kbd>创建建筑</kbd> - 正交多边形建筑，靠近首点时自动闭合</li>
<li><kbd>修改</kbd> - 拖拽建筑/场所/区域标签</li>
<li><kbd>删除</kbd> - 删除建筑/场所/区域</li>
</ul>` },
  { id: "nodes", title: "节点操作", content: `<h2>节点操作指南</h2>
<h3>创建节点</h3><p>创建模式下点击画布，新节点自动<b>吸附到16格网格交点</b>，作为孤立节点存在。</p>
<h3>编辑节点信息</h3><p>右键节点 → <kbd>📝 编辑节点信息</kbd>，可设置：</p><ul>
<li><strong>所属道路</strong>：只读显示节点归属的道路</li>
<li><strong>Y 高度</strong>：Minecraft 世界 Y 坐标（支持负数，如 -64）</li>
<li><strong>备注</strong>：节点名称/描述，有备注时画布上显示红色文字</li>
</ul>
<h3>左侧面板</h3><p>选中节点后左侧显示：坐标、Y高度、相邻连线数、所属道路、备注。</p>
<h3>右键菜单</h3><p>右键节点可：设为起点/终点、查看信息、编辑节点信息；右键空白处可添加点位。</p>` },
  { id: "roads", title: "道路管理", content: `<h2>道路管理</h2>
<h3>创建道路</h3><p>在选择模式下按道路顺序选择至少2个节点，再点击<kbd>用选中点创建道路</kbd>。两个节点之间不需要存在中间节点。道路名称必填、道路ID必须唯一。</p>
<h3>切换道路</h3><p>左侧道路列表中点击道路名称切换。双击道路名可定位视图到该道路。</p>
<h3>道路元信息</h3><p>右键画布上的道路名称标签 → <kbd>⚙ 更改道路元信息</kbd>，右侧弹出面板可编辑：</p><ul>
<li>道路名称、ID、等级、方向</li>
<li>速度限制（km/h）、车道数</li>
<li>标签字体大小</li>
</ul>
<h3>道路可见性</h3><p>道路列表中勾选/取消复选框控制道路在地图上的显示。</p>` },
  { id: "connections", title: "连接系统", content: `<h2>连接与归属</h2>
<h3>未绑定草稿链</h3><p>连接工具可把未绑定节点连成草稿链。创建或并入道路时，只有完整、无分叉、无环且没有连接到未选节点的单链才会被消费。</p>
<h3>道路之间</h3><p>同图层同坐标端点合并为共享路口；不同坐标端点由用户明确选择空缺路段归属，也可以用选择工具建立第三条有名称的道路。</p>
<h3>跨层道路</h3><p>一条道路可以同时包含地面、高架与地下段：在同一条道路里继续添加异层节点即可，不需要新建道路，也没有单独的"跨层转换"对象。跨层道路在每个它触及的图层里都能选中与编辑，选择工具可以把异层节点合并进同一条道路（跨层融合）；图层交界由节点自身图层决定，导航据此播报进入/退出隧道与上下高架。</p><h3>匝道</h3><p>匝道是独立的一条道路：在道路元信息里勾选"匝道模式"（位于总宽度与单行道之间），导航即播报"向 XX 方向出匝道"，未勾选则播报"往 XX 方向走"。</p>
<h3>删除与分割</h3><p>正式道路路段不能直接删除。使用分割工具在中间节点处分成两条道路，再分别编辑；共享节点不会被误删。</p>` },
  { id: "sync", title: "游戏同步", content: `<h2>游戏同步</h2><p>通过 HTTP API 与 Minecraft 模组客户端通信（同源 API）。</p>
<h3>功能</h3><ul>
<li><kbd>从客户端导入</kbd> - 拉取游戏中的道路数据到编辑器</li>
<li><kbd>同步到客户端</kbd> - 推送编辑器数据到游戏（保存道路后自动推送）</li>
<li>自动检测同源 API 服务</li>
<li>每30秒自动检查连接状态</li>
</ul>` },
  { id: "buildings", title: "建筑与区域", content: `<h2>建筑与区域</h2>
<h3>创建建筑</h3><p>地标工具栏→创建建筑，点击画布创建正交多边形轮廓。靠近首点时出现吸附提示，双击或再次点击首点完成闭合。</p>
<h3>添加场所</h3><p>选择“添加场所”后点击建筑内部，可设置名称和通用场所类型。室内楼层与详细设施将在后续室内地图中处理。</p>
<h3>区域</h3><p>创建模式下点击画布创建区域多边形，双击完成。区域标签可拖拽。</p>
<h3>删除</h3><p>删除模式下双击建筑/区域（非节点区域）可删除。</p>` },
  { id: "shortcuts", title: "快捷键", content: `<h2>快捷键</h2><ul>
<li><kbd>Ctrl+Z</kbd> 撤销（最多200步）</li>
<li><kbd>Delete</kbd> 在删除模式中删除当前选中的节点</li>
<li><kbd>Escape</kbd> 取消连接锚点 / 关闭弹窗</li>
<li><kbd>滚轮</kbd> 缩放（0.5x ~ 128x）</li>
<li><kbd>? 按钮</kbd> 打开帮助面板</li>
<li><kbd>右键</kbd> 上下文菜单（节点/道路标签/空白处各有不同选项）</li>
<li><kbd>拖拽</kbd> 空白区域平移视图 / 节点移动位置</li>
</ul>` },
  { id: "saves", title: "存档管理", content: `<h2>存档管理</h2><p>点击右下角 💾 按钮打开存档面板。</p><ul>
<li>创建多个存档槽位</li>
<li>加载/导出/删除存档</li>
<li>从 JSON 文件导入存档</li>
<li>存档包含：节点、道路、连线、区域、建筑、场所</li>
</ul>` }
];

function renderHelpToc() {
  document.getElementById("helpToc").innerHTML = helpChapters.map((ch, i) =>
    `<div class="help-toc-item${i === 0 ? " active" : ""}" data-id="${ch.id}">${ch.title}</div>`
  ).join("");
  document.querySelectorAll(".help-toc-item").forEach(item => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".help-toc-item").forEach(el => el.classList.remove("active"));
      item.classList.add("active");
      const ch = helpChapters.find(c => c.id === item.dataset.id);
      if (ch) helpContentEl.innerHTML = ch.content;
    });
  });
  if (helpChapters.length > 0) helpContentEl.innerHTML = helpChapters[0].content;
}

function showHelp() { helpOverlay.classList.add("show"); }
function hideHelp() { helpOverlay.classList.remove("show"); }
renderHelpToc();

document.getElementById("helpBtn").addEventListener("click", showHelp);
helpOverlay.addEventListener("click", e => { if (e.target === helpOverlay) hideHelp(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && helpOverlay.classList.contains("show")) { hideHelp(); }
});

// ============================================================
//  第20区：初始化
// ============================================================
async function init() {
  state.apiBase = detectApiBase();
  await requireLogin();
  loadUiSettings();
  initSettingsMenu();
  resizeCanvas();
  state.dataset = createEmptyDataset();
  state.routingModel = null;

  state.apiBase = detectApiBase();

  // 适配视口
  if (state.dataset.city && state.dataset.city.border) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    state.dataset.city.border.forEach(p => {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    });
    setViewport({ minX, maxX, minZ, maxZ }, 48);
  }

  renderRoadList();
  refreshChips();
  setMode("create");
  checkSync();

  // 每30秒检查同步
  setInterval(checkSync, 30000);
  pollPlayerPosition();
  setInterval(pollPlayerPosition, 500);

  window.addEventListener("resize", resizeCanvas);
  draw();
}

init().catch(console.error);

// ==================== REQ-203 / REQ-204 / REQ-210 / REQ-216 / REQ-217 ====================
// 自绘确认窗、编辑平面 Y 控件、建路弹窗、核心信息 12 项详情。

let planeY = 64;

/** 当前编辑平面 Y（新建节点默认取此值，REQ-204 联动）。 */
function currentPlaneY() { return planeY; }

/** 夹紧到 −64…320 并取整（REQ-204）。 */
function clampPlaneY(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return planeY;
  return Math.max(-64, Math.min(320, n));
}

function renderPlaneY() {
  const el = document.getElementById("planeYValue");
  if (el) el.textContent = String(planeY);
}

function initPlaneYControl() {
  const box = document.getElementById("planeYControl");
  if (!box) return;
  box.querySelectorAll(".plane-y-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      planeY = clampPlaneY(planeY + Number(btn.dataset.step));
      renderPlaneY();
    });
  });
  renderPlaneY();
}

/** 自绘确认窗（REQ-203 / REQ-205）：返回 Promise<boolean>，替代原生 confirm。 */
function showConfirm(options) {
  const opt = options || {};
  const overlay = document.getElementById("confirmOverlay");
  if (!overlay) return Promise.resolve(false);
  document.getElementById("confirmTitle").textContent = opt.title || "确认操作";
  document.getElementById("confirmMessage").textContent = opt.message || "";
  const warn = document.getElementById("confirmWarning");
  warn.textContent = opt.warning || "";
  warn.hidden = !opt.warning;
  overlay.hidden = false;
  return new Promise(resolve => {
    const okBtn = document.getElementById("confirmOk");
    const cancelBtn = document.getElementById("confirmCancel");
    const done = value => {
      overlay.hidden = true;
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      resolve(value);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
  });
}

function roadLengthOf(road) {
  const pts = (road.pointIndices || []).map(i => state.nodes[i]).filter(Boolean);
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  return sum;
}

/** 当前正在编辑核心信息的道路（保存时回写）。 */
let editingCoreRoad = null;

function coreInfoRow(label, inputHtml, readonly) {
  return '<div class="row' + (readonly ? " readonly" : "") + '"><label>' + label + '</label>' + inputHtml + '</div>';
}

/**
 * 核心信息编辑界面（唯一编辑入口）：8 项可编辑控件。
 * 只读展示全部移到「道路元信息」弹窗，这里不再占用展示空间。
 */
function renderCoreInfo(road) {
  const box = document.getElementById("coreInfoDetail");
  if (!box) return;
  const r = road || {};
  const nameOnly = String(r.name || "").split("|")[0];
  const dir = r.oneWay ? (r.oneWayDirection === "REVERSE" ? "REVERSE" : "FORWARD") : "TWO";
  const typeOpts = [["TUNNEL", "隧道"], ["UNDERGROUND", "地下"], ["GROUND", "地面"], ["ELEVATED", "高架"], ["RAMP", "匝道"]]
    .map(p => '<option value="' + p[0] + '"' + ((r.roadType || "GROUND") === p[0] ? " selected" : "") + '>' + p[1] + '</option>').join("");
  const levelOpts = [["REGULAR_ROAD", "一般道路"], ["STRATEGIC_ROUTE", "主要干线"], ["HIGHWAY", "高速公路"], ["EXPRESSWAY", "快速公路"], ["LANE", "小巷"]]
    .map(p => '<option value="' + p[0] + '"' + ((r.level || "REGULAR_ROAD") === p[0] ? " selected" : "") + '>' + p[1] + '</option>').join("");
  const dirOpts = [["TWO", "双向"], ["FORWARD", "正向单行"], ["REVERSE", "反向单行"]]
    .map(p => '<option value="' + p[0] + '"' + (dir === p[0] ? " selected" : "") + '>' + p[1] + '</option>').join("");

  box.innerHTML = [
    coreInfoRow("类型", '<select id="ciRoadType">' + typeOpts + '</select>', false),
    coreInfoRow("名称", '<input id="ciName" type="text" value="' + escapeHtml(nameOnly) + '">', false),
    coreInfoRow("等级", '<select id="ciLevel">' + levelOpts + '</select>', false),
    coreInfoRow("车道数", '<input id="ciLanes" type="number" min="1" max="12" value="' + (r.lanes || 2) + '">', false),
    coreInfoRow("限速", '<input id="ciSpeed" type="number" min="0" max="240" value="' + (r.speed || 0) + '">', false),
    coreInfoRow("方向", '<select id="ciDirection">' + dirOpts + '</select>', false),
    coreInfoRow("是否闭环", '<input type="text" value="' + (r.closed ? "是" : "否") + '（自动）" readonly>', true),
    coreInfoRow("标注字体", '<input id="ciLabelFont" type="number" min="1" max="50" step="1" value="' + (r.labelFontSize || 12) + '">', false)
  ].join("");

  renderMetaSummary(r);
}

/** 把 12 项只读信息填进元信息弹窗的展示区（不参与编辑）。 */
/** 元信息弹窗当前展示的道路（供“编辑核心信息”按钮取用，避免误用 activeRoadIndex）。 */
let currentMetaRoad = null;

function renderMetaSummary(r) {
  currentMetaRoad = r || null;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(text);
  };
  set("msType", { TUNNEL: "隧道", UNDERGROUND: "地下", GROUND: "地面", ELEVATED: "高架", RAMP: "匝道" }[r.roadType || "GROUND"] || "地面");
  set("msName", String(r.name || "-").split("|")[0]);
  set("msLevel", { REGULAR_ROAD: "一般道路", STRATEGIC_ROUTE: "主要干线", HIGHWAY: "高速公路", EXPRESSWAY: "快速公路", LANE: "小巷" }[r.level || "REGULAR_ROAD"] || "一般道路");
  set("msLength", Math.round(roadLengthOf(r)) + " 米");
  set("msLanes", r.lanes || 2);
  set("msWidth", Math.round(r.roadWidth || (r.lanes || 2) * 3) + " 米");
  set("msSpeed", r.speed ? r.speed + " km/h" : "缺省");
  set("msDir", r.oneWay ? (r.oneWayDirection === "REVERSE" ? "反向单行" : "正向单行") : "双向");
  set("msClosed", r.closed ? "是" : "否");
  set("msNodes", (r.pointIndices || []).length);
  set("msRoadId", r.roadId || "-");
  set("msFont", r.labelFontSize || 12);
}

/** 保存核心信息：把 8 项编辑控件全部回写到道路模型。 */
function saveCoreInfo() {
  const road = editingCoreRoad;
  if (!road) return;
  const nameEl = document.getElementById("ciName");
  const name = (nameEl ? nameEl.value : "").trim();
  if (!name) { showStatus("道路名称不能为空", "error"); return; }
  pushHistory();
  road.name = name.includes("|") ? name : name + "|" + name;
  road.roadType = document.getElementById("ciRoadType").value;
  // 更改2：图层与类型同一套 5 值词表，类型改了图层跟着走。
  // 关键：必须把该道路的所有节点一起迁到新图层；否则一条路内部出现"混合图层节点"，
  // 相邻两节点图层不同会被 isCrossLayerConnection() 判成跨层段，从而染成灰蓝/紫色。
  road.elevationLayer = road.roadType;
  (road.pointIndices || []).forEach(idx => {
    const node = state.nodes[idx];
    if (node) node.elevationLayer = road.elevationLayer;
  });
  road.level = document.getElementById("ciLevel").value;
  road.lanes = Math.max(1, Math.min(12, parseInt(document.getElementById("ciLanes").value, 10) || 1));
  road.speed = Math.max(0, Math.min(240, parseInt(document.getElementById("ciSpeed").value, 10) || 0));
  const dir = document.getElementById("ciDirection").value;
  road.oneWay = dir !== "TWO";
  if (road.oneWay) road.oneWayDirection = dir === "REVERSE" ? "REVERSE" : "FORWARD";
  // 闭环是几何推导值，不由界面写入
  // 标注字体：真实字段名是 labelFontSize（渲染侧 roadLabelFontSize() 读的就是它）
  road.labelFontSize = Math.max(1, Math.min(50, parseInt(document.getElementById("ciLabelFont").value, 10) || 12));
  refreshAll();
  const dialog = document.getElementById("coreInfoDialog");
  if (dialog) dialog.hidden = true;
  showStatus("核心信息已更新，点右上💾上传到游戏端", "success");
}

function openCoreInfoDialog(road) {
  editingCoreRoad = road || null;
  renderCoreInfo(road);
  const dialog = document.getElementById("coreInfoDialog");
  if (dialog) dialog.hidden = false;
}

function openCreateRoadDialog() {
  const dialog = document.getElementById("createRoadDialog");
  if (!dialog) return;
  const nameEl = document.getElementById("createRoadName");
  const submit = document.getElementById("createRoadSubmit");
  if (!nameEl || !submit) return;
  nameEl.value = "";
  submit.disabled = true;
  nameEl.oninput = () => { submit.disabled = nameEl.value.trim().length === 0; };
  dialog.hidden = false;
}

function initEditorUiExtras() {
  initPlaneYControl();
  // 元信息弹窗里的“编辑核心信息”入口
  const coreBtn = document.getElementById("openCoreInfoBtn");
  if (coreBtn) {
    coreBtn.addEventListener("click", () => {
      const road = currentMetaRoad || state.roads[state.activeRoadIndex];
      if (!road) { showStatus("请先选中一条道路", "error"); return; }
      openCoreInfoDialog(road);
    });
  }
  const createBtn = document.getElementById("createRoadBtn");
  if (createBtn) createBtn.addEventListener("click", openCreateRoadDialog);
  const createCancel = document.getElementById("createRoadCancel");
  if (createCancel) {
    createCancel.addEventListener("click", () => {
      const d = document.getElementById("createRoadDialog");
      if (d) d.hidden = true;
    });
  }
  const createSubmit = document.getElementById("createRoadSubmit");
  if (createSubmit) {
    createSubmit.addEventListener("click", () => {
      const typeEl = document.getElementById("createRoadType");
      const road = state.roads[state.roads.length - 1];
      if (road && typeEl) road.roadType = typeEl.value;
      const d = document.getElementById("createRoadDialog");
      if (d) d.hidden = true;
    });
  }
  const coreClose = document.getElementById("coreInfoClose");
  if (coreClose) {
    coreClose.addEventListener("click", () => {
      const d = document.getElementById("coreInfoDialog");
      if (d) d.hidden = true;
    });
  }
  const coreSave = document.getElementById("coreInfoSave");
  if (coreSave) coreSave.addEventListener("click", saveCoreInfo);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initEditorUiExtras);
} else {
  initEditorUiExtras();
}
// 顶层语句全部执行完毕（说明没有在初始化中途抛错而中断）
window.__pmcEditorStarted = true;

// —— 网页资源更新检测 ——
// 浏览器不会替换"已经在运行的页面"里的 JS（no-store 只影响缓存文件），
// 所以这里对比本次加载与服务器当前提供的脚本指纹，发现变化就在缩放读数上提示刷新。
// 刻意不自动刷新：编辑器可能有未保存的编辑，自动刷新会丢失。
(function watchAssetUpdates() {
  const signatureOf = text => {
    let hash = 0;
    for (let i = 0; i < text.length; i += 53) {
      hash = (hash * 31 + text.charCodeAt(i)) % 1000000007;
    }
    return text.length + ":" + hash;
  };
  const check = async () => {
    try {
      const response = await fetch("./path-editor.js", { cache: "no-store" });
      if (!response.ok) return;
      const signature = signatureOf(await response.text());
      const previous = sessionStorage.getItem("pmc_editor_asset_sig");
      if (previous && previous !== signature) {
        if (!window.__pmcAssetStale) { window.__pmcAssetStale = true; draw(); }
      } else if (!previous) {
        sessionStorage.setItem("pmc_editor_asset_sig", signature);
      }
    } catch { /* 离线/服务未就绪时忽略 */ }
  };
  void check();
  setInterval(check, 20000);
})();
// ==== 拓扑界面 → 编辑器：节点导入桥 ====
// 供 path-editor-topology.js 调用，把拓扑界面打好的点导入为道路节点。

window.__pathEditorBridge = {
  addNodes(points) {
    if (!Array.isArray(points) || points.length === 0) return 0;
    pushHistory();
    let added = 0;
    for (const p of points) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      state.nodes.push({
        x: p.x,
        z: p.z,
        y: currentPlaneY(),
        elevationLayer: state.elevationLayer,
      });
      added++;
    }
    refreshAll();
    return added;
  },
  nodeCount() {
    return state.nodes.length;
  },
};