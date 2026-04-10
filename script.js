import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ==================== KHỞI TẠO THREE.JS ====================
const container = document.getElementById('threeContainer');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87CEEB);
scene.fog = new THREE.FogExp2(0x87CEEB, 0.003);

const camera = new THREE.PerspectiveCamera(55, container.clientWidth / container.clientHeight, 0.1, 2000);
camera.position.set(-120, 80, 120);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const dirLight = new THREE.DirectionalLight(0xfffbe8, 1.0);
dirLight.position.set(100, 150, 80);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
dirLight.shadow.camera.near = 0.5;
dirLight.shadow.camera.far = 500;
dirLight.shadow.camera.left = -300;
dirLight.shadow.camera.right = 300;
dirLight.shadow.camera.top = 300;
dirLight.shadow.camera.bottom = -300;
scene.add(dirLight);
scene.add(new THREE.HemisphereLight(0x87CEEB, 0x4a6741, 0.4));

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 20, 0);
controls.maxPolarAngle = Math.PI * 0.85;

// ==================== BIẾN TOÀN CỤC ====================
let bridgeMesh = null;
let cableMeshes = [];
let bridgeDeckY = 3;
let isSimulating = false;
let simulationTime = 0;
let physicsAccumulator = 0;
const FIXED_DT = 1 / 300;
let carZs = [-300];
let carsOnBridge = false;
let sensorPosition = 0.5;
let currentChartMode = 'all';
let chartData = { time: [], Z: [], X: [], Y: [] };
const MAX_CHART_POINTS = 600;
let _forcedZ = [], _forcedT = [], _freeZ = [], _freeT = [];
let _transTime = -1, _analyzed = false, _prevOnBridge = false;

let secondaryCount = 2, secondaryLength = 100, mainLength = 150;
let BRIDGE_LENGTH = secondaryCount * secondaryLength + mainLength;
let BRIDGE_Z_START = -BRIDGE_LENGTH / 2;
let BRIDGE_Z_END = BRIDGE_LENGTH / 2;
let spans = [];

// Các mode dao động riêng
const CAC_MODE_DAO_DONG = [
    { name: "Vertical_1", dir: "Z", omega: 2 * Math.PI * 0.0455, dampRatio: 0.015, phi: (s) => Math.sin(Math.PI * s), q: 0, qd: 0 },
    { name: "Vertical_2", dir: "Z", omega: 2 * Math.PI * 0.0463, dampRatio: 0.015, phi: (s) => Math.sin(2 * Math.PI * s), q: 0, qd: 0 },
    { name: "Lateral", dir: "X", omega: 2 * Math.PI * 0.055, dampRatio: 0.012, phi: (s) => Math.sin(Math.PI * s), q: 0, qd: 0 },
    { name: "Longitudinal", dir: "Y", omega: 2 * Math.PI * 0.33, dampRatio: 0.02, phi: (s) => Math.sin(Math.PI * s), q: 0, qd: 0 }
];

// Xe tải
const carGeo = new THREE.BoxGeometry(2, 1.5, 6);
const carMat = new THREE.MeshStandardMaterial({ color: 0xffdd00 });
const car = new THREE.Mesh(carGeo, carMat);
car.castShadow = true;
car.position.set(0, 5, -300);
car.visible = false;
scene.add(car);
const cars = [car];

// ==================== HÀM TIỆN ÍCH ====================
function capNhatNhipCau() {
    const leftCount = Math.floor(secondaryCount / 2);
    const rightCount = secondaryCount - leftCount;
    spans = [];
    let cumulative = 0;
    for (let i = 0; i < leftCount; i++) {
        spans.push({ start: cumulative, length: secondaryLength });
        cumulative += secondaryLength;
    }
    spans.push({ start: cumulative, length: mainLength });
    cumulative += mainLength;
    for (let i = 0; i < rightCount; i++) {
        spans.push({ start: cumulative, length: secondaryLength });
        cumulative += secondaryLength;
    }
}

function capNhatChieuDaiCau() {
    secondaryCount = parseInt(document.getElementById('inputSecondaryCount').value) || 2;
    secondaryLength = parseFloat(document.getElementById('inputSecondaryLength').value) || 100;
    mainLength = parseFloat(document.getElementById('inputMainLength').value) || 150;
    BRIDGE_LENGTH = secondaryCount * secondaryLength + mainLength;
    BRIDGE_Z_START = -BRIDGE_LENGTH / 2;
    BRIDGE_Z_END = BRIDGE_LENGTH / 2;
    capNhatNhipCau();
    document.getElementById('totalLengthDisplay').innerText = BRIDGE_LENGTH.toFixed(1);
}

function tinhBienDoChoPhep(chieuDaiNhip_m) {
    const E_GPa = parseFloat(document.getElementById('inputE').value) || 200;
    const sigma_MPa = parseFloat(document.getElementById('inputSigma').value) || 250;
    const h_m = parseFloat(document.getElementById('inputHeight').value) || 2.5;
    const c = parseFloat(document.getElementById('inputCoeffC').value) || 10.8;
    const E_Pa = E_GPa * 1e9;
    const sigma_Pa = sigma_MPa * 1e6;
    const L = chieuDaiNhip_m;
    const A_m = (sigma_Pa * L * L) / (c * E_Pa * h_m);
    return Math.max(A_m * 1000, 0.01);
}

function kichHoatCanhBao(noiDung) {
    isSimulating = false;
    const banner = document.getElementById('dangerBanner');
    banner.style.background = '#ff1744';
    banner.innerText = noiDung;
    banner.style.opacity = '1';
    banner.classList.add('blink');
    document.getElementById('statusText').innerHTML = `<span style="color:#ff1744">⛔ ĐÃ DỪNG - ${noiDung}</span>`;
}

function tinhLucKichThich(t) {
    if (t < 0) return 0;
    const F0 = parseFloat(document.getElementById('inputForce').value) || 30;
    const v = parseFloat(document.getElementById('inputVehicleSpeed').value) || 20;
    const mCar = parseFloat(document.getElementById('inputVehicleMass').value) || 30000;
    const staticLoad = mCar * 9.81;
    const dynFactor = 1.0 + 0.02 * v;
    const amp = F0 * staticLoad * dynFactor;
    const lambda = 5.0;
    const omega_road = 2.0 * Math.PI * v / lambda;
    const tau = 4.0 / (1.0 + 0.03 * v);
    return amp * Math.exp(-t / tau) * Math.sin(omega_road * t);
}

// ==================== CẬP NHẬT VẬT LÝ ====================
function capNhatVatLy(dt) {
    if (!isSimulating) return;
    simulationTime += dt;

    const m_user = parseFloat(document.getElementById('inputMass').value) || 2.5e6;
    const k_user = parseFloat(document.getElementById('inputStiffness').value) || 1.8e8;
    const c_user = parseFloat(document.getElementById('inputDamping').value) || 3.0e5;
    const F_t = tinhLucKichThich(simulationTime);

    let spatialFactor = 0;
    carZs.forEach(zc => {
        const s = (zc - BRIDGE_Z_START) / BRIDGE_LENGTH;
        if (s > 0 && s < 1) spatialFactor += Math.exp(-Math.pow(s - 0.5, 2) / 0.08);
    });

    CAC_MODE_DAO_DONG.forEach((mode, idx) => {
        const massFrac = [1.0, 0.8, 0.7, 0.5][idx];
        const kStiffScale = [1.0, 1.8, 2.5, 4.0][idx];
        const cDampScale = [1.0, 0.8, 0.6, 0.7][idx];
        const forceFractions = [1.0, 0.8, 1.0, 1.0];
        const m_modal = m_user * massFrac;
        const k_modal_eff = k_user * kStiffScale * massFrac;
        const c_modal_eff = c_user * cDampScale * massFrac;
        const F_modal = F_t * spatialFactor * forceFractions[idx];

        const rk4 = (q, qd, dt) => {
            const f = (q_, qd_) => (F_modal - c_modal_eff * qd_ - k_modal_eff * q_) / m_modal;
            const k1q = qd; const k1v = f(q, qd);
            const k2q = qd + dt/2 * k1v; const k2v = f(q + dt/2 * k1q, qd + dt/2 * k1v);
            const k3q = qd + dt/2 * k2v; const k3v = f(q + dt/2 * k2q, qd + dt/2 * k2v);
            const k4q = qd + dt * k3v; const k4v = f(q + dt * k3q, qd + dt * k3v);
            return {
                q: q + dt/6 * (k1q + 2*k2q + 2*k3q + k4q),
                qd: qd + dt/6 * (k1v + 2*k2v + 2*k3v + k4v)
            };
        };
        const res = rk4(mode.q, mode.qd, dt);
        mode.q = res.q;
        mode.qd = res.qd;
    });

    // Kiểm tra an toàn theo ứng suất
    const vehicleZ = carZs[0];
    if (vehicleZ >= BRIDGE_Z_START && vehicleZ <= BRIDGE_Z_END) {
        const distFromLeft = vehicleZ - BRIDGE_Z_START;
        let spanLength = mainLength;
        for (let span of spans) {
            if (distFromLeft >= span.start && distFromLeft <= span.start + span.length) {
                spanLength = span.length;
                break;
            }
        }
        const A_allow_mm = tinhBienDoChoPhep(spanLength);
        document.getElementById('stressCheckDisplay').innerHTML = `${A_allow_mm.toFixed(2)} mm (nhịp ${spanLength.toFixed(0)}m)`;

        const s_vehicle = Math.max(0, Math.min(1, (vehicleZ - BRIDGE_Z_START) / BRIDGE_LENGTH));
        const Zdispl_vehicle = CAC_MODE_DAO_DONG.filter(m => m.dir === 'Z').reduce((s, m_) => s + m_.q * m_.phi(s_vehicle), 0) * 1000;
        if (Math.abs(Zdispl_vehicle) > A_allow_mm) {
            kichHoatCanhBao(`VƯỢT GIỚI HẠN ỨNG SUẤT: Biên độ ${Math.abs(Zdispl_vehicle).toFixed(1)} mm > ${A_allow_mm.toFixed(1)} mm (nhịp ${spanLength.toFixed(0)}m)`);
            return;
        }
    } else {
        document.getElementById('stressCheckDisplay').innerHTML = '---';
    }

    // Lấy biên độ tại sensor
    const Zdispl_sensor = CAC_MODE_DAO_DONG.filter(m => m.dir === 'Z').reduce((s, m_) => s + m_.q * m_.phi(sensorPosition), 0) * 1000;
    const Xdispl = CAC_MODE_DAO_DONG.filter(m => m.dir === 'X').reduce((s, m_) => s + m_.q * m_.phi(sensorPosition), 0) * 1000;
    const Ydispl = CAC_MODE_DAO_DONG.filter(m => m.dir === 'Y').reduce((s, m_) => s + m_.q * m_.phi(sensorPosition), 0) * 1000;

    const lastT = chartData.time.length > 0 ? chartData.time[chartData.time.length - 1] : -1;
    if (simulationTime - lastT >= 0.015) {
        chartData.time.push(simulationTime);
        chartData.Z.push(Zdispl_sensor);
        chartData.X.push(Xdispl);
        chartData.Y.push(Ydispl);
        while (chartData.time.length > MAX_CHART_POINTS) {
            ['time', 'Z', 'X', 'Y'].forEach(k => chartData[k].shift());
        }
    }

    const A_allow_main = tinhBienDoChoPhep(mainLength);
    const maxPct = (Math.abs(Zdispl_sensor) / A_allow_main) * 100;
    capNhatHienThiAnToan(maxPct);

    if (carsOnBridge) {
        _forcedZ.push(Zdispl_sensor);
        _forcedT.push(simulationTime);
    } else {
        _freeZ.push(Zdispl_sensor);
        _freeT.push(simulationTime);
        if (_prevOnBridge && _transTime < 0) _transTime = simulationTime;
    }
    _prevOnBridge = carsOnBridge;

    if (_transTime > 0 && !_analyzed && (simulationTime - _transTime) >= 1.5) {
        _analyzed = true;
        phanTichDaoDong();
    }

    document.getElementById('timeText').innerText = simulationTime.toFixed(2) + ' s';
    document.getElementById('ampZText').innerText = Zdispl_sensor.toFixed(3) + ' mm';
    document.getElementById('ampXText').innerText = Xdispl.toFixed(3) + ' mm';
    document.getElementById('ampYText').innerText = Ydispl.toFixed(3) + ' mm';
    document.getElementById('forceText').innerText = (F_t / 1000).toFixed(1) + ' kN';

    const totalEnergy = CAC_MODE_DAO_DONG.reduce((acc, m_) => acc + 0.5 * (m_.omega * m_.omega * 2.5e6) * m_.q * m_.q, 0);
    const v_now = parseFloat(document.getElementById('inputVehicleSpeed').value) || 20;
    const minCrossTime = (BRIDGE_LENGTH + 90) / v_now;
    if (!carsOnBridge && totalEnergy < 0.5 && simulationTime > minCrossTime) {
        if (_transTime > 0 && !_analyzed) phanTichDaoDong();
        isSimulating = false;
        document.getElementById('statusText').innerText = '✓ Đã cân bằng';
        document.getElementById('statusText').style.color = '#2ed573';
    }
}

function capNhatHienThiAnToan(phanTram) {
    const warn = document.getElementById('bridgeWarning');
    const banner = document.getElementById('dangerBanner');
    let level = 'AN TOÀN', color = '#4facfe', bg = 'transparent', emoji = '✅';
    if (phanTram > 85) { level = 'NGUY HIỂM'; color = '#ff5722'; bg = 'rgba(255,87,34,0.1)'; emoji = '🔴'; }
    else if (phanTram > 70) { level = 'CẢNH BÁO CAO'; color = '#ff9800'; bg = 'rgba(255,152,0,0.08)'; emoji = '🟠'; }
    else if (phanTram > 50) { level = 'THEO DÕI'; color = '#ffeb3b'; bg = 'rgba(255,235,59,0.05)'; emoji = '🟡'; }
    document.getElementById('statusBox').style.background = bg;
    if (phanTram > 50) {
        warn.style.opacity = Math.min((phanTram - 50) / 50, 1) * 0.8;
        banner.style.opacity = '1';
        banner.style.background = color;
        banner.style.color = phanTram > 85 ? '#fff' : '#000';
        banner.innerText = `${emoji} ${level}  (${phanTram.toFixed(0)}% giới hạn ứng suất)`;
        banner.classList.remove('blink');
    } else {
        warn.style.opacity = '0';
        banner.style.opacity = '0';
        banner.classList.remove('blink');
    }
    if (phanTram <= 100) document.getElementById('statusText').innerHTML = `<span style="color:${color}">${emoji} ${level}</span>`;
}

// ==================== CẬP NHẬT HÌNH HỌC CẦU ====================
function capNhatHinhHocCau() {
    if (!bridgeMesh) return;
    const pos = bridgeMesh.geometry.attributes.position;
    const orig = bridgeMesh.geometry.userData.originalPos;
    if (!orig) return;
    const L = BRIDGE_LENGTH;
    for (let i = 0; i < pos.count; i++) {
        const ix = i * 3;
        const x0 = orig[ix], y0 = orig[ix+1], z0 = orig[ix+2];
        const s = (x0 + L/2) / L;
        if (s < 0 || s > 1) continue;
        let dY = 0, dX = 0, dZ_long = 0;
        CAC_MODE_DAO_DONG.forEach(mode => {
            const sh = mode.phi(s);
            if (mode.dir === 'Z') dY += mode.q * sh;
            if (mode.dir === 'X') dX += mode.q * sh;
            if (mode.dir === 'Y') dZ_long += mode.q * sh * 0.3;
        });
        pos.array[ix] = x0 + dX;
        pos.array[ix+1] = y0 + dY;
        pos.array[ix+2] = z0 + dZ_long;
    }
    pos.needsUpdate = true;
    bridgeMesh.geometry.computeVertexNormals();
}

function capNhatDayCao() {
    cableMeshes.forEach(cd => {
        const mesh = cd.mesh;
        if (!mesh?.geometry) return;
        const pos = mesh.geometry.attributes.position;
        const orig = mesh.geometry.userData.originalPos;
        if (!orig || cd.height <= 0) return;
        const cableCenterX = (cd.box.min.x + cd.box.max.x) / 2;
        const s = Math.max(0, Math.min(1, (cableCenterX + BRIDGE_LENGTH/2) / BRIDGE_LENGTH));
        let deckDY = 0;
        CAC_MODE_DAO_DONG.forEach(mode => { if (mode.dir === 'Z') deckDY += mode.q * mode.phi(s); });
        const mainAmp = CAC_MODE_DAO_DONG[0].q + CAC_MODE_DAO_DONG[1].q * 0.5;
        for (let i = 0; i < pos.count; i++) {
            const ix = i * 3;
            const y0 = orig[ix+1];
            const s_cable = Math.max(0, Math.min(1, (y0 - cd.minY) / cd.height));
            const dY_cable = deckDY * (1 - s_cable);
            const wave = mainAmp * 0.15 * Math.sin(Math.PI * s_cable) * Math.sin(simulationTime * (4.0 + s_cable * 3));
            pos.array[ix] = orig[ix] + wave * 0.2;
            pos.array[ix+1] = orig[ix+1] + dY_cable;
            pos.array[ix+2] = orig[ix+2] + wave * 0.2;
        }
        pos.needsUpdate = true;
    });
}

// ==================== BIỂU ĐỒ ====================
function veBieuDo() {
    const canvas = document.getElementById('oscilloscopeCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const newW = Math.round(rect.width * dpr);
    const newH = Math.round(rect.height * dpr);
    if (canvas.width !== newW || canvas.height !== newH) { canvas.width = newW; canvas.height = newH; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width, H = rect.height;
    const pad = { top: 28, right: 20, bottom: 28, left: 52 };
    const cW = W - pad.left - pad.right;
    const cH = H - pad.top - pad.bottom;
    const cy = pad.top + cH/2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    let maxAmp = 3;
    if (chartData.time.length >= 2) {
        const dataMax = Math.max(...[chartData.Z, chartData.X, chartData.Y].map(d => Math.max(...d.map(Math.abs))));
        maxAmp = Math.max(dataMax * 1.25, 1.0);
    }
    const getY = v => cy - (v / maxAmp) * (cH/2);
    const getX = t => {
        const t0 = chartData.time[0], t1 = chartData.time[chartData.time.length-1];
        return pad.left + ((t - t0) / Math.max(t1 - t0, 1)) * cW;
    };

    ctx.strokeStyle = '#eaeaea';
    ctx.lineWidth = 0.8;
    for (let i = 0; i <= 10; i++) {
        const x = pad.left + i * cW/10;
        ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + cH); ctx.stroke();
    }
    for (let i = 0; i <= 8; i++) {
        const y = pad.top + i * cH/8;
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + cW, y); ctx.stroke();
    }
    ctx.strokeStyle = '#aaa'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.left, cy); ctx.lineTo(pad.left + cW, cy); ctx.stroke();

    let currentSpanLimit = tinhBienDoChoPhep(mainLength);
    if (carZs && carZs[0] >= BRIDGE_Z_START && carZs[0] <= BRIDGE_Z_END) {
        const dist = carZs[0] - BRIDGE_Z_START;
        for (let span of spans) {
            if (dist >= span.start && dist <= span.start + span.length) {
                currentSpanLimit = tinhBienDoChoPhep(span.length);
                break;
            }
        }
    }
    const zLimitMM = currentSpanLimit;
    if (zLimitMM <= maxAmp) {
        ctx.setLineDash([4,4]);
        ctx.strokeStyle = 'rgba(220,38,38,0.5)';
        ctx.lineWidth = 1.5;
        [zLimitMM, -zLimitMM].forEach(v => {
            ctx.beginPath(); ctx.moveTo(pad.left, getY(v)); ctx.lineTo(pad.left + cW, getY(v)); ctx.stroke();
        });
        ctx.fillStyle = 'rgba(220,38,38,0.6)';
        ctx.font = '8px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`Giới hạn ứng suất: ${zLimitMM.toFixed(0)} mm`, pad.left + 3, getY(zLimitMM) - 2);
    }
    ctx.setLineDash([]);

    ctx.fillStyle = '#333'; ctx.font = '10px monospace'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
        const v = maxAmp - (2*maxAmp/4)*i;
        ctx.fillText(v.toFixed(1), pad.left - 4, getY(v) + 3);
    }

    if (chartData.time.length < 2) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Nhấn ▶ BẮT ĐẦU để khởi chạy mô phỏng FEM', W/2, H/2);
        return;
    }

    const drawSignal = (data, color, lw, visible) => {
        if (!visible) return;
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        let started = false;
        for (let i = 0; i < data.length; i++) {
            const px = getX(chartData.time[i]);
            const py = getY(data[i]);
            if (!started) { ctx.moveTo(px, py); started = true; }
            else ctx.lineTo(px, py);
        }
        ctx.stroke();
    };
    const m = currentChartMode;
    drawSignal(chartData.Y, '#22cc44', 1.5, m === 'all' || m === 'longitudinal');
    drawSignal(chartData.X, '#4466ff', 1.5, m === 'all' || m === 'lateral');
    drawSignal(chartData.Z, '#ff2222', 2.5, m === 'all' || m === 'vertical');

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    const modeLabel = { all:'TẤT CẢ PHƯƠNG', vertical:'PHƯƠNG ĐỨNG (Z)', lateral:'PHƯƠNG NGANG (X)', longitudinal:'PHƯƠNG DỌC CẦU (Y)' }[m] || '';
    ctx.fillText(`DAO ĐỘNG FEM — ${modeLabel} — Sensor ${(sensorPosition*100).toFixed(0)}%  (±${maxAmp.toFixed(2)} mm)  [Giới hạn ứng suất = ${zLimitMM.toFixed(0)} mm]`, W/2, 16);
    ctx.fillStyle = '#555'; ctx.font = '9px monospace'; ctx.textAlign = 'center';
    const t0 = chartData.time[0], t1 = chartData.time[chartData.time.length-1];
    ctx.fillText(t0.toFixed(1)+'s', pad.left, H-6);
    ctx.fillText(((t0+t1)/2).toFixed(1)+'s', W/2, H-6);
    ctx.fillText(t1.toFixed(1)+'s', W-pad.right, H-6);
}

// ==================== SƠ ĐỒ CẦU ====================
function capNhatSoDo() {
    const truck = document.getElementById('truckIcon');
    const sensor = document.getElementById('sensorMarker');
    const sensorLbl = document.getElementById('sensorLabel');
    const normZ = (carZs[0] - BRIDGE_Z_START) / BRIDGE_LENGTH;
    if (normZ >= 0 && normZ <= 1) {
        truck.style.display = 'block';
        truck.style.left = (5 + normZ * 90) + '%';
    } else truck.style.display = 'none';
    const sPct = 5 + sensorPosition * 90;
    sensor.style.left = sPct + '%';
    sensorLbl.style.left = sPct + '%';
    document.getElementById('sensorPosText').innerText = (sensorPosition * 100).toFixed(0) + '%';

    const wrap = document.getElementById('schematicWrap');
    wrap.querySelectorAll('.span-marker, .span-label').forEach(el => el.remove());
    const leftCount = Math.floor(secondaryCount / 2);
    const rightCount = secondaryCount - leftCount;
    let cumulative = 0, boundaries = [];
    for (let i = 0; i < leftCount; i++) { cumulative += secondaryLength; boundaries.push(cumulative); }
    cumulative += mainLength; boundaries.push(cumulative);
    for (let i = 0; i < rightCount-1; i++) { cumulative += secondaryLength; boundaries.push(cumulative); }
    boundaries.forEach((pos, idx) => {
        const pct = 5 + (pos / BRIDGE_LENGTH) * 90;
        const marker = document.createElement('div');
        marker.className = 'span-marker';
        marker.style.left = pct + '%';
        wrap.appendChild(marker);
        const label = document.createElement('div');
        label.className = 'span-label';
        label.style.left = pct + '%';
        label.innerText = 'nhịp ' + (idx + 2);
        wrap.appendChild(label);
    });
}

// ==================== PHÂN TÍCH DAO ĐỘNG ====================
function phatHienChuKy(times, values) {
    if (!times || times.length < 4) return 1/0.0455;
    const mean = values.reduce((a,b)=>a+b,0)/values.length;
    const c = values.map(v=>v-mean);
    let up = [];
    for (let i=1; i<c.length; i++) {
        if (c[i-1]<=0 && c[i]>0) {
            const frac = -c[i-1]/(c[i]-c[i-1]);
            up.push(times[i-1] + frac*(times[i]-times[i-1]));
        }
    }
    if (up.length>=2) {
        let sum=0; for(let i=1;i<up.length;i++) sum+=up[i]-up[i-1];
        return sum/(up.length-1);
    }
    let dn=[];
    for(let i=1;i<c.length;i++) {
        if(c[i-1]>0 && c[i]<=0) {
            const frac = c[i-1]/(c[i-1]-c[i]);
            dn.push(times[i-1] + frac*(times[i]-times[i-1]));
        }
    }
    if(dn.length>=2) {
        let sum=0; for(let i=1;i<dn.length;i++) sum+=dn[i]-dn[i-1];
        return sum/(dn.length-1);
    }
    return 1/0.0455;
}

function uocLuongHeSoCan(values) {
    const peaks = [];
    for(let i=1;i<values.length-1;i++) {
        if(values[i]>values[i-1] && values[i]>values[i+1] && values[i]>0.3) peaks.push(values[i]);
    }
    if(peaks.length<2) return null;
    const n = peaks.length-1;
    const delta = Math.log(peaks[0]/peaks[peaks.length-1])/n;
    return Math.max(0, Math.min(delta/Math.sqrt(4*Math.PI*Math.PI+delta*delta),0.5));
}

function phanTichDaoDong() {
    const forcedAmp = _forcedZ.length>0 ? Math.max(..._forcedZ.map(Math.abs)) : 0;
    const forcedPeriod = phatHienChuKy(_forcedT, _forcedZ);
    const forcedFreq = forcedPeriod ? 1/forcedPeriod : null;
    const freeInsufficient = _freeZ.length<4;
    const freeAmp = _freeZ.length>0 ? Math.max(..._freeZ.map(Math.abs)) : 0;
    const freePeriod = freeInsufficient ? null : phatHienChuKy(_freeT, _freeZ);
    const freeFreq = freePeriod ? 1/freePeriod : null;
    const zetaEst = uocLuongHeSoCan(_freeZ);
    const zeta = (zetaEst!==null) ? zetaEst : 0.015;
    const vSpeed = parseFloat(document.getElementById('inputVehicleSpeed').value) || 20;
    const lambda = 5.0;
    const f_road = vSpeed / lambda;
    const f_cross = vSpeed / BRIDGE_LENGTH;
    const femRef = [
        { label: 'Mode 1 — Uốn đ.xứng', f: 0.0455 },
        { label: 'Mode 2 — Uốn p.xứng', f: 0.0463 },
        { label: 'Mode 3 — Tổ hợp ngang', f: 0.055 },
        { label: 'Mode 4 — Dọc cầu', f: 0.330 }
    ];
    const modeResults = femRef.map(m => {
        const r = f_road / m.f;
        const denom = Math.sqrt(Math.pow(1-r*r,2) + Math.pow(2*zeta*r,2));
        const DMF = denom>1e-9 ? 1/denom : 99;
        const v_res = m.f * lambda;
        const v_res_kmh = v_res * 3.6;
        const isRisk = Math.abs(r-1) < 0.10;
        return { ...m, r, DMF, v_res, v_res_kmh, isRisk };
    });
    const warnings = modeResults.filter(m => m.isRisk);
    const A_allow_main = tinhBienDoChoPhep(mainLength);
    const peakAmp_mm = Math.max(forcedAmp, freeAmp);
    const stressPct = (peakAmp_mm / A_allow_main)*100;
    const stressColor = stressPct>100 ? '#ff1744' : stressPct>70 ? '#ff9800' : '#2ed573';
    const stressBg = stressPct>70 ? 'rgba(255,100,0,0.12)' : 'rgba(46,213,115,0.08)';
    const stressEl = document.getElementById('rp_stress');
    stressEl.style.cssText = `margin-bottom:5px;padding:5px;border-radius:3px;font-size:8.5px;border:1px solid ${stressColor};background:${stressBg};color:${stressColor}`;
    stressEl.innerHTML = `🔧 KIỂM TRA ỨNG SUẤT (công thức A = [σ]·L²/(c·E·h))<br>
        Biên độ max: <b>${peakAmp_mm.toFixed(2)} mm</b> &nbsp;|&nbsp; 
        Giới hạn cho phép (nhịp chính ${mainLength}m): <b>${A_allow_main.toFixed(2)} mm</b><br>
        → <b>${stressPct.toFixed(1)}%</b> ngưỡng ứng suất`;

    document.getElementById('rp_speed_line').innerText = `Vận tốc xe: ${vSpeed.toFixed(1)} m/s (${(vSpeed*3.6).toFixed(1)} km/h)`;
    document.getElementById('rp_fAmp').innerText = forcedAmp.toFixed(3)+' mm';
    document.getElementById('rp_fFreq').innerText = forcedFreq ? forcedFreq.toFixed(4)+' Hz' : '—';
    document.getElementById('rp_fPer').innerText = forcedPeriod ? forcedPeriod.toFixed(3)+' s' : '—';
    document.getElementById('rp_dAmp').innerText = freeInsufficient ? '(dao động tắt nhanh)' : freeAmp.toFixed(3)+' mm';
    document.getElementById('rp_dFreq').innerText = freeInsufficient ? '(không đủ dữ liệu)' : (freeFreq ? freeFreq.toFixed(4)+' Hz' : '—');
    document.getElementById('rp_dPer').innerText = freeInsufficient ? '—' : (freePeriod ? freePeriod.toFixed(3)+' s' : '—');
    document.getElementById('rp_zeta').innerText = (zetaEst!==null && !freeInsufficient) ? (zetaEst*100).toFixed(2) : '~1.5%  (FEM mặc định)';
    document.getElementById('rp_exc_road').innerHTML = `${f_road.toFixed(4)} Hz  |  T = ${(1/f_road).toFixed(4)} s  (v=${vSpeed} m/s ÷ λ=5m)`;
    document.getElementById('rp_exc_cross').innerHTML = `${f_cross.toFixed(5)} Hz  |  T = ${(1/f_cross).toFixed(1)} s  (v=${vSpeed} m/s ÷ L=${BRIDGE_LENGTH.toFixed(1)} m)`;

    const wEl = document.getElementById('rp_warn');
    if (warnings.length>0) {
        wEl.style.cssText = 'display:block;padding:5px;border-radius:4px;margin-bottom:5px;background:rgba(255,23,68,0.15);border:1px solid #ff4444;color:#ff4444;font-size:9px;font-weight:bold;text-align:center;white-space:pre-line;';
        wEl.innerText = '⚠️ PHÁT HIỆN NGUY CƠ CỘNG HƯỞNG!\n' + warnings.map(w => w.label + '\nr = ' + w.r.toFixed(3) + ', DMF = ' + w.DMF.toFixed(1) + '×\nv_cộng_hưởng = ' + w.v_res.toFixed(1) + ' m/s  (' + w.v_res_kmh.toFixed(0) + ' km/h)').join('\n─\n');
    } else {
        const near = modeResults.reduce((a,b)=>Math.abs(a.r-1)<Math.abs(b.r-1)?a:b);
        wEl.style.cssText = 'display:block;padding:5px;border-radius:4px;margin-bottom:5px;background:rgba(46,213,115,0.08);border:1px solid #2ed573;color:#2ed573;font-size:9px;text-align:center;white-space:pre-line;';
        wEl.innerText = '✅ Không có nguy cơ cộng hưởng\nMode gần nhất: ' + near.label + '\nr = ' + near.r.toFixed(3) + ',  DMF = ' + near.DMF.toFixed(2) + '×';
    }

    document.getElementById('rp_table').innerHTML = '<table style="width:100%;border-collapse:collapse;font-size:8.5px;"><tr style="background:#1a2a4a;"><th style="padding:2px 3px;color:#4facfe;text-align:left">Mode</th><th style="padding:2px 3px;color:#4facfe;text-align:center">fₙ (Hz)</th><th style="padding:2px 3px;color:#4facfe;text-align:center">Vận tốc cộng hưởng</th><th style="padding:2px 3px;color:#4facfe;text-align:center">r = f/fₙ</th><th style="padding:2px 3px;color:#4facfe;text-align:center">Hệ số DMF</th></tr>' +
        modeResults.map(m => `<tr style="border-bottom:1px solid #1a2a4a;background:${m.isRisk?'rgba(255,23,68,0.18)':''}">
            <td style="padding:2px 3px;color:${m.isRisk?'#ff6666':'#999'}">${m.label}</td>
            <td style="padding:2px 3px;color:#4facfe;text-align:center">${m.f}</td>
            <td style="padding:2px 3px;text-align:center;"><span style="color:#ffaa00">${m.v_res.toFixed(2)} m/s</span><br><span style="color:#44ff99">${m.v_res_kmh.toFixed(1)} km/h</span></td>
            <td style="padding:2px 3px;text-align:center;color:${m.isRisk?'#ff6666':'#aaa'}">${m.r.toFixed(4)}</td>
            <td style="padding:2px 3px;text-align:center;color:${m.isRisk?'#ff4444':'#4facfe'}">${m.DMF.toFixed(1)}×</td>
        </tr>`).join('') + '</td>';
}

// ==================== ĐIỀU KHIỂN MÔ PHỎNG ====================
window.batDauMoPhong = function() {
    if (!bridgeMesh) { alert('Model chưa tải xong!'); return; }
    isSimulating = true;
    simulationTime = 0;
    physicsAccumulator = 0;
    CAC_MODE_DAO_DONG.forEach((mode, idx) => { mode.q = 0; mode.qd = [0.012,0.006,0.01,0.01][idx]; });
    chartData = { time: [], Z: [], X: [], Y: [] };
    _forcedZ = []; _forcedT = []; _freeZ = []; _freeT = [];
    _transTime = -1; _analyzed = false; _prevOnBridge = false;
    document.getElementById('resultsPanel').style.display = 'none';
    carZs = [BRIDGE_Z_START];
    carsOnBridge = false;
    cars.forEach(car => { car.visible = true; car.position.set(0, bridgeDeckY+1.2, carZs[0]); });
    const banner = document.getElementById('dangerBanner');
    banner.style.opacity = '0'; banner.classList.remove('blink');
    document.getElementById('bridgeWarning').style.opacity = '0';
    document.getElementById('statusText').innerText = '▶ Đang chạy...';
    document.getElementById('statusText').style.color = '#4facfe';
};

window.dungMoPhong = function() {
    if (!isSimulating) return;
    isSimulating = false;
    document.getElementById('statusText').innerText = '⏸ Tạm dừng';
    document.getElementById('statusText').style.color = '#ff9800';
};

window.khoiDongLai = function() {
    isSimulating = false;
    simulationTime = 0;
    physicsAccumulator = 0;
    CAC_MODE_DAO_DONG.forEach(m => { m.q = 0; m.qd = 0; });
    chartData = { time: [], Z: [], X: [], Y: [] };
    carZs = [-300];
    carsOnBridge = false;
    cars.forEach(c => c.visible = false);
    if (bridgeMesh?.geometry?.userData?.originalPos) {
        const pos = bridgeMesh.geometry.attributes.position;
        const orig = bridgeMesh.geometry.userData.originalPos;
        for (let i=0; i<orig.length; i++) pos.array[i] = orig[i];
        pos.needsUpdate = true;
    }
    cableMeshes.forEach(cd => {
        if (!cd.mesh?.geometry?.userData?.originalPos) return;
        const pos = cd.mesh.geometry.attributes.position;
        const orig = cd.mesh.geometry.userData.originalPos;
        for (let i=0; i<orig.length; i++) pos.array[i] = orig[i];
        pos.needsUpdate = true;
    });
    const banner = document.getElementById('dangerBanner');
    banner.style.opacity = '0'; banner.classList.remove('blink');
    document.getElementById('bridgeWarning').style.opacity = '0';
    document.getElementById('statusBox').style.background = 'transparent';
    document.getElementById('statusText').innerHTML = '✓ Sẵn sàng!';
    document.getElementById('statusText').style.color = '#2ed573';
    document.getElementById('timeText').innerText = '0.00 s';
    document.getElementById('ampZText').innerText = '0.000 mm';
    document.getElementById('ampXText').innerText = '0.000 mm';
    document.getElementById('ampYText').innerText = '0.000 mm';
    document.getElementById('forceText').innerText = '0.0 kN';
    _forcedZ = []; _forcedT = []; _freeZ = []; _freeT = [];
    _transTime = -1; _analyzed = false; _prevOnBridge = false;
    document.getElementById('resultsPanel').style.display = 'none';
    const rw = document.getElementById('rp_warn');
    if (rw) rw.innerText = '';
};

window.datCheDoBieuDo = function(mode) {
    currentChartMode = mode;
    document.querySelectorAll('.chart-tab').forEach(b => b.classList.remove('active'));
    const map = { all:'.tab-all', vertical:'.tab-vertical', lateral:'.tab-lateral', longitudinal:'.tab-long' };
    const el = document.querySelector(map[mode]);
    if (el) el.classList.add('active');
};

// ==================== TẢI MODEL 3D ====================
const loader = new GLTFLoader();
loader.load('cauVersionFinalofFinal.glb',
    (gltf) => {
        scene.add(gltf.scene);
        document.getElementById('loading').style.display = 'none';
        gltf.scene.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = true; child.receiveShadow = true;
            const nl = child.name.toLowerCase();
            if (nl === 'bridge_body' || nl.includes('deck')) {
                if (!bridgeMesh) {
                    bridgeMesh = child;
                    bridgeMesh.geometry.userData.originalPos = bridgeMesh.geometry.attributes.position.array.slice();
                    bridgeMesh.geometry.computeBoundingBox();
                    bridgeDeckY = bridgeMesh.geometry.boundingBox.max.y;
                }
            }
            if (nl.includes('cable') || nl.includes('wire') || nl.includes('cables')) {
                if (!child.geometry?.attributes?.position) return;
                child.geometry.userData.originalPos = child.geometry.attributes.position.array.slice();
                child.geometry.computeBoundingBox();
                const box = child.geometry.boundingBox;
                if (!box) return;
                const geomPos = child.geometry.attributes.position;
                let sumZ=0,cnt=0;
                for(let i=0;i<geomPos.count;i++) {
                    if(Math.abs(geomPos.getY(i)-box.min.y)<1.0) { sumZ+=geomPos.getZ(i); cnt++; }
                }
                const deckConnectionZ = cnt>0 ? sumZ/cnt : 0;
                child.updateWorldMatrix(true,false);
                const wv = new THREE.Vector3(0,0,deckConnectionZ);
                wv.applyMatrix4(child.matrixWorld);
                cableMeshes.push({ mesh:child, name:child.name, box, height:box.max.y-box.min.y, minY:box.min.y, deckConnectionZ:wv.z });
            }
        });
        document.getElementById('statusText').innerText = '✓ Sẵn sàng!';
        document.getElementById('statusText').style.color = '#2ed573';
    },
    (prog) => { if(prog.total>0) document.getElementById('loadingText').innerText = `Đang tải... ${(prog.loaded/prog.total*100).toFixed(0)}%`; },
    (err) => {
        console.error(err);
        document.getElementById('loading').innerHTML = '<div style="color:red">⚠ Lỗi tải model GLB!<br>Dùng model mặc định</div>';
        const boxGeo = new THREE.BoxGeometry(350,2,20);
        const boxMat = new THREE.MeshStandardMaterial({ color:0xcccccc });
        bridgeMesh = new THREE.Mesh(boxGeo, boxMat);
        bridgeMesh.position.set(0,10,0);
        bridgeMesh.castShadow = true; bridgeMesh.receiveShadow = true;
        scene.add(bridgeMesh);
        bridgeMesh.geometry.userData.originalPos = bridgeMesh.geometry.attributes.position.array.slice();
        bridgeDeckY = 11;
        document.getElementById('statusText').innerText = '✓ Sẵn sàng!';
    }
);

// ==================== VÒNG LẶP CHÍNH ====================
const clock = new THREE.Clock();
function vongLapChinh() {
    requestAnimationFrame(vongLapChinh);
    let dt = clock.getDelta();
    if (dt > 0.1) dt = 0.1;
    if (isSimulating) {
        const v_vis = parseFloat(document.getElementById('inputVehicleSpeed').value) || 20;
        let onBridge = 0;
        for (let i=0; i<cars.length; i++) {
            carZs[i] += v_vis * dt;
            if (carZs[i] >= BRIDGE_Z_START && carZs[i] <= BRIDGE_Z_END) {
                const carS = Math.max(0, Math.min(1, (carZs[i]-BRIDGE_Z_START)/BRIDGE_LENGTH));
                const dY = CAC_MODE_DAO_DONG.filter(m=>m.dir==='Z').reduce((sum,m_)=>sum + m_.q * m_.phi(carS),0);
                cars[i].position.set(0, bridgeDeckY+1.2 + dY*2, carZs[i]);
                cars[i].visible = true;
                if (carZs[i] >= BRIDGE_Z_START && carZs[i] <= BRIDGE_Z_END) onBridge++;
            } else cars[i].visible = false;
        }
        carsOnBridge = onBridge > 0;
    }
    physicsAccumulator += dt;
    while (physicsAccumulator >= FIXED_DT) {
        capNhatVatLy(FIXED_DT);
        physicsAccumulator -= FIXED_DT;
    }
    if (bridgeMesh) {
        capNhatHinhHocCau();
        capNhatDayCao();
    }
    veBieuDo();
    capNhatSoDo();
    controls.update();
    renderer.render(scene, camera);
}
vongLapChinh();

// ==================== GẮN SỰ KIỆN ====================
document.getElementById('startBtn').onclick = () => batDauMoPhong();
document.getElementById('stopBtn').onclick = () => dungMoPhong();
document.getElementById('restartBtn').onclick = () => khoiDongLai();
document.getElementById('inputVehicleSpeed').addEventListener('input', function() {
    const speed = parseFloat(this.value) || 20;
    document.getElementById('speedKmph').innerText = (speed * 3.6).toFixed(1);
});
document.querySelectorAll('.chart-tab').forEach(btn => {
    btn.addEventListener('click', () => datCheDoBieuDo(btn.getAttribute('data-mode')));
});
document.getElementById('schematicWrap').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    sensorPosition = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width * 1.05 - 0.025));
    chartData = { time: [], Z: [], X: [], Y: [] };
    capNhatSoDo();
});
document.getElementById('inputSecondaryCount').addEventListener('input', capNhatChieuDaiCau);
document.getElementById('inputSecondaryLength').addEventListener('input', capNhatChieuDaiCau);
document.getElementById('inputMainLength').addEventListener('input', capNhatChieuDaiCau);

window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
});

// Khởi tạo
capNhatChieuDaiCau();