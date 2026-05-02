/**
 * DefSim Pro — Defense Simulation with Leaflet Live Map
 * Vanilla JS + Leaflet.js for real-world map with zoom/pan
 */

// ===== CONFIG =====
const UNIT_TYPES = {
    infantry:  { hp: 100, maxHp: 100, damage: 20, rangeKm: 50,   icon: '🏃', size: [28,28] },
    tank:      { hp: 300, maxHp: 300, damage: 50, rangeKm: 100,  icon: '🚜', size: [32,32] },
    drone:     { hp: 50,  maxHp: 50,  damage: 30, rangeKm: 200,  icon: '✈️', size: [30,30] },
    satellite: { hp: 500, maxHp: 500, damage: 150,rangeKm: 2000, icon: '🛰️', size: [34,34] }
};

const generateId = () => Math.random().toString(36).substr(2, 9);

// Haversine distance in km
function distKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ===== UNIT CLASS =====
class Unit {
    constructor(type, team, lat, lng) {
        this.id = generateId();
        this.type = type;
        this.team = team;
        this.lat = lat;
        this.lng = lng;
        this.hp = UNIT_TYPES[type].hp;
        this.maxHp = UNIT_TYPES[type].maxHp;
        this.damage = UNIT_TYPES[type].damage;
        this.rangeKm = UNIT_TYPES[type].rangeKm;
        this.marker = null;
        this.rangeCircle = null;
        this.acted = false;
    }
    takeDamage(dmg) { this.hp = Math.max(0, this.hp - dmg); return this.hp <= 0; }
    isAlive() { return this.hp > 0; }
}

// ===== GAME ENGINE =====
class GameEngine {
    constructor() {
        this.units = [];
        this.isRunning = false;
        this.tickCount = 0;
        this.tickInterval = null;
        this.attackLines = [];
        this.settings = { fog: false, rain: false, showRanges: true };
        this.rainParticles = [];

        this.initMap();
        this.ui = new UIController(this);
        this.initWeather();
        this.weatherLoop();
    }

    initMap() {
        // Create Leaflet map centered on India
        this.map = L.map('map', {
            center: [20.5937, 78.9629],
            zoom: 5,
            zoomControl: true,
            attributionControl: true
        });

        // Satellite imagery tiles (ESRI World Imagery — colorful satellite view)
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            attribution: 'Tiles &copy; Esri | DefSim Pro',
            maxZoom: 19
        }).addTo(this.map);

        // Labels overlay on top of satellite view (city names, borders)
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            pane: 'overlayPane'
        }).addTo(this.map);

        // Attack lines layer
        this.attackLayerGroup = L.layerGroup().addTo(this.map);

        // Map click to place units
        this.map.on('click', (e) => {
            if (this.ui.role !== 'admin') return;
            this.addUnit(this.ui.selectedUnit, this.ui.selectedTeam, e.latlng.lat, e.latlng.lng);
        });

        // Update coords display on mouse move
        this.map.on('mousemove', (e) => {
            document.getElementById('coords-display').textContent =
                `Lat: ${e.latlng.lat.toFixed(4)} | Lng: ${e.latlng.lng.toFixed(4)}`;
        });

        // Update zoom display
        this.map.on('zoomend', () => {
            document.getElementById('zoom-level').textContent = this.map.getZoom();
        });
    }

    addUnit(type, team, lat, lng) {
        const unit = new Unit(type, team, lat, lng);
        const color = team === 'blue' ? '#3b82f6' : '#ef4444';

        // Create custom icon marker
        const icon = L.divIcon({
            className: `unit-marker ${team}-marker`,
            html: `<div style="position:relative">
                <span style="font-size:22px">${UNIT_TYPES[type].icon}</span>
                <div style="position:absolute;bottom:-6px;left:50%;transform:translateX(-50%);width:24px;height:3px;background:${color};border-radius:2px;box-shadow:0 0 6px ${color}"></div>
            </div>`,
            iconSize: UNIT_TYPES[type].size,
            iconAnchor: [UNIT_TYPES[type].size[0]/2, UNIT_TYPES[type].size[1]/2]
        });

        unit.marker = L.marker([lat, lng], { icon, draggable: false }).addTo(this.map);
        unit.marker.bindPopup(() => this.createPopup(unit));

        // Range circle
        if (this.settings.showRanges) {
            unit.rangeCircle = L.circle([lat, lng], {
                radius: unit.rangeKm * 1000,
                color: color, fillColor: color,
                fillOpacity: 0.04, weight: 1, opacity: 0.3,
                dashArray: '6, 4'
            }).addTo(this.map);
        }

        this.units.push(unit);
        this.ui.log(`${team.toUpperCase()} ${type} deployed at ${lat.toFixed(2)}, ${lng.toFixed(2)}`, 'info');
        this.ui.updateDashboard();
        return unit;
    }

    createPopup(unit) {
        const hpPct = (unit.hp / unit.maxHp * 100).toFixed(0);
        const barColor = hpPct > 60 ? '#22c55e' : hpPct > 30 ? '#eab308' : '#ef4444';
        return `<div class="unit-popup">
            <strong>${unit.team.toUpperCase()} ${unit.type.toUpperCase()}</strong><br>
            <div class="hp-bar"><div class="hp-fill" style="width:${hpPct}%;background:${barColor}"></div></div>
            HP: ${unit.hp}/${unit.maxHp} | DMG: ${unit.damage}<br>
            Range: ${unit.rangeKm} km<br>
            <small>Pos: ${unit.lat.toFixed(4)}, ${unit.lng.toFixed(4)}</small>
        </div>`;
    }

    removeUnit(unit) {
        if (unit.marker) this.map.removeLayer(unit.marker);
        if (unit.rangeCircle) this.map.removeLayer(unit.rangeCircle);
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this.tickInterval = setInterval(() => this.processTick(), 1500);
        this.ui.log('Simulation STARTED', 'system');
        this.ui.updateStatus('Running', 'running');
    }

    pause() {
        this.isRunning = false;
        clearInterval(this.tickInterval);
        this.ui.log('Simulation PAUSED', 'system');
        this.ui.updateStatus('Paused', 'paused');
    }

    step() {
        this.processTick();
        this.ui.log(`Manual step → Tick ${this.tickCount}`, 'system');
    }

    reset() {
        this.pause();
        this.tickCount = 0;
        this.units.forEach(u => this.removeUnit(u));
        this.units = [];
        this.attackLayerGroup.clearLayers();
        this.ui.log('Simulation RESET', 'system');
        this.ui.updateStatus('Idle', 'idle');
        this.ui.healthHistory = { blue: [], red: [] };
        this.ui.updateDashboard();
    }

    processTick() {
        this.tickCount++;
        this.attackLayerGroup.clearLayers();
        this.units.forEach(u => u.acted = false);

        const alive = this.units.filter(u => u.isAlive());
        alive.forEach(unit => {
            if (unit.acted) return;
            const enemies = alive.filter(u => u.team !== unit.team && u.isAlive());
            if (!enemies.length) return;

            // Find nearest enemy
            let nearest = null, minD = Infinity;
            enemies.forEach(e => {
                const d = distKm(unit.lat, unit.lng, e.lat, e.lng);
                if (d < minD) { minD = d; nearest = e; }
            });
            if (!nearest) return;

            if (minD <= unit.rangeKm) {
                // ATTACK
                const killed = nearest.takeDamage(unit.damage);
                this.ui.log(`${unit.team} ${unit.type} → ${nearest.team} ${nearest.type} (${unit.damage} dmg)`, 'attack');
                this.drawAttackLine(unit, nearest);

                if (killed) {
                    this.ui.log(`💥 ${nearest.team} ${nearest.type} DESTROYED!`, 'destroy');
                    this.removeUnit(nearest);
                }
                unit.acted = true;
            } else {
                // MOVE toward enemy (small step)
                const stepFactor = 0.15;
                const dlat = (nearest.lat - unit.lat) * stepFactor;
                const dlng = (nearest.lng - unit.lng) * stepFactor;
                unit.lat += dlat;
                unit.lng += dlng;
                unit.marker.setLatLng([unit.lat, unit.lng]);
                if (unit.rangeCircle) unit.rangeCircle.setLatLng([unit.lat, unit.lng]);
                unit.acted = true;
            }
        });

        // Remove dead units from array
        this.units = this.units.filter(u => u.isAlive());
        this.ui.updateDashboard();

        // Check win condition
        const blueAlive = this.units.filter(u => u.team === 'blue').length;
        const redAlive = this.units.filter(u => u.team === 'red').length;
        if (this.units.length > 0 && (blueAlive === 0 || redAlive === 0)) {
            this.pause();
            const winner = blueAlive > 0 ? 'BLUE' : 'RED';
            this.ui.log(`🏆 ${winner} TEAM WINS!`, 'system');
        }
    }

    drawAttackLine(attacker, target) {
        const isSatellite = attacker.type === 'satellite';
        const color = isSatellite ? '#00e5ff' : (attacker.team === 'blue' ? '#3b82f6' : '#ef4444');
        const weight = isSatellite ? 4 : 2;

        const line = L.polyline(
            [[attacker.lat, attacker.lng], [target.lat, target.lng]],
            { color, weight, opacity: 0.8, dashArray: isSatellite ? null : '8,6',
              className: 'attack-line' }
        ).addTo(this.attackLayerGroup);

        // Impact circle at target
        L.circle([target.lat, target.lng], {
            radius: isSatellite ? 50000 : 15000,
            color, fillColor: color, fillOpacity: 0.15,
            weight: 2, opacity: 0.6
        }).addTo(this.attackLayerGroup);

        // Auto-remove after delay
        setTimeout(() => { this.attackLayerGroup.removeLayer(line); }, 1200);
    }

    // ===== WEATHER =====
    initWeather() {
        const canvas = document.getElementById('weather-layer');
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        this.weatherCtx = canvas.getContext('2d');
        for (let i = 0; i < 150; i++) {
            this.rainParticles.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height,
                speed: 8 + Math.random() * 12,
                length: 10 + Math.random() * 15
            });
        }
        window.addEventListener('resize', () => {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        });
    }

    weatherLoop() {
        const canvas = document.getElementById('weather-layer');
        const ctx = this.weatherCtx;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (this.settings.rain) {
            ctx.strokeStyle = 'rgba(150, 200, 255, 0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            this.rainParticles.forEach(p => {
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - 3, p.y + p.length);
                p.y += p.speed;
                p.x -= 1.5;
                if (p.y > canvas.height) { p.y = -20; p.x = Math.random() * canvas.width + 50; }
            });
            ctx.stroke();
        }
        requestAnimationFrame(() => this.weatherLoop());
    }

    // ===== SAVE / LOAD =====
    saveState() {
        const data = this.units.map(u => ({
            type: u.type, team: u.team, lat: u.lat, lng: u.lng, hp: u.hp
        }));
        localStorage.setItem('defSimPro', JSON.stringify({ units: data, tick: this.tickCount }));
        this.ui.log('💾 Scenario SAVED', 'system');
    }

    loadState() {
        const raw = localStorage.getItem('defSimPro');
        if (!raw) { this.ui.log('No saved scenario found.', 'system'); return; }
        this.reset();
        const data = JSON.parse(raw);
        data.units.forEach(u => {
            const unit = this.addUnit(u.type, u.team, u.lat, u.lng);
            unit.hp = u.hp;
        });
        this.tickCount = data.tick || 0;
        this.ui.log('📂 Scenario LOADED', 'system');
        this.ui.updateDashboard();
    }

    loadDemo() {
        this.reset();
        // Blue team — India
        this.addUnit('satellite', 'blue', 28.6139, 77.2090); // Delhi
        this.addUnit('tank', 'blue', 19.0760, 72.8777);       // Mumbai
        this.addUnit('infantry', 'blue', 12.9716, 77.5946);   // Bangalore
        this.addUnit('drone', 'blue', 22.5726, 88.3639);      // Kolkata
        this.addUnit('tank', 'blue', 26.9124, 75.7873);       // Jaipur

        // Red team — nearby
        this.addUnit('tank', 'red', 33.6844, 73.0479);        // Islamabad
        this.addUnit('infantry', 'red', 31.5497, 74.3436);    // Lahore
        this.addUnit('drone', 'red', 34.0151, 71.5249);       // Peshawar
        this.addUnit('tank', 'red', 25.3960, 68.3578);        // Hyderabad PK
        this.addUnit('infantry', 'red', 30.1575, 71.5249);    // Multan

        this.map.setView([25, 75], 5);
        this.ui.log('🎯 Demo scenario loaded — India defense', 'system');
    }

    toggleRanges() {
        this.settings.showRanges = !this.settings.showRanges;
        this.units.forEach(u => {
            if (this.settings.showRanges) {
                if (!u.rangeCircle) {
                    const color = u.team === 'blue' ? '#3b82f6' : '#ef4444';
                    u.rangeCircle = L.circle([u.lat, u.lng], {
                        radius: u.rangeKm * 1000, color, fillColor: color,
                        fillOpacity: 0.04, weight: 1, opacity: 0.3, dashArray: '6, 4'
                    }).addTo(this.map);
                }
            } else {
                if (u.rangeCircle) { this.map.removeLayer(u.rangeCircle); u.rangeCircle = null; }
            }
        });
    }
}

// ===== UI CONTROLLER =====
class UIController {
    constructor(engine) {
        this.engine = engine;
        this.role = 'admin';
        this.selectedTeam = 'blue';
        this.selectedUnit = 'infantry';
        this.healthHistory = { blue: [], red: [] };

        this.chartCanvas = document.getElementById('health-chart');
        this.chartCtx = this.chartCanvas.getContext('2d');

        this.setupListeners();
        this.log('🛡️ DefSim Pro initialized — click anywhere on the map to place units', 'system');
        this.updateDashboard();
    }

    setupListeners() {
        document.getElementById('btn-start').onclick = () => { if (this.role==='admin') { this.engine.start(); document.getElementById('btn-start').disabled=true; document.getElementById('btn-pause').disabled=false; }};
        document.getElementById('btn-pause').onclick = () => { if (this.role==='admin') { this.engine.pause(); document.getElementById('btn-start').disabled=false; document.getElementById('btn-pause').disabled=true; }};
        document.getElementById('btn-step').onclick = () => { if (this.role==='admin') this.engine.step(); };
        document.getElementById('btn-reset').onclick = () => { if (this.role==='admin') { this.engine.reset(); document.getElementById('btn-start').disabled=false; document.getElementById('btn-pause').disabled=true; }};
        document.getElementById('btn-save').onclick = () => { if (this.role==='admin') this.engine.saveState(); };
        document.getElementById('btn-load').onclick = () => { if (this.role==='admin') this.engine.loadState(); };
        document.getElementById('btn-demo').onclick = () => { if (this.role==='admin') this.engine.loadDemo(); };

        document.getElementById('btn-locate').onclick = () => {
            if (navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(pos => {
                    this.engine.map.setView([pos.coords.latitude, pos.coords.longitude], 12);
                    this.log(`📍 Located: ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`, 'system');
                }, () => this.log('Location access denied', 'system'));
            }
        };

        // Unit selection
        document.querySelectorAll('.unit-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.unit-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.selectedTeam = btn.dataset.team;
                this.selectedUnit = btn.dataset.unit;
            });
        });

        // Toggles
        document.getElementById('fog-toggle').onchange = (e) => { this.engine.settings.fog = e.target.checked; };
        document.getElementById('rain-toggle').onchange = (e) => { this.engine.settings.rain = e.target.checked; };
        document.getElementById('range-toggle').onchange = () => { this.engine.toggleRanges(); };

        // Role
        document.getElementById('role-select').onchange = (e) => {
            this.role = e.target.value;
            const dis = this.role !== 'admin';
            ['btn-start','btn-pause','btn-step','btn-reset','btn-save','btn-load','btn-demo'].forEach(id => document.getElementById(id).disabled = dis);
            document.querySelectorAll('.unit-btn').forEach(b => b.disabled = dis);
            this.log(`Switched to ${this.role.toUpperCase()} mode`, 'system');
        };
    }

    log(message, type) {
        const el = document.getElementById('event-logs');
        const div = document.createElement('div');
        div.className = `log-entry log-${type}`;
        div.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
        el.appendChild(div);
        el.scrollTop = el.scrollHeight;
    }

    updateStatus(text, cls) {
        const el = document.getElementById('sim-status');
        el.textContent = text;
        el.className = `status-${cls}`;
    }

    updateDashboard() {
        document.getElementById('sim-tick').textContent = this.engine.tickCount;
        const blue = this.engine.units.filter(u => u.team === 'blue');
        const red = this.engine.units.filter(u => u.team === 'red');
        document.getElementById('blue-alive').textContent = blue.length;
        document.getElementById('red-alive').textContent = red.length;
        document.getElementById('blue-hp').textContent = blue.reduce((s, u) => s + u.hp, 0);
        document.getElementById('red-hp').textContent = red.reduce((s, u) => s + u.hp, 0);

        // Chart
        this.healthHistory.blue.push(blue.reduce((s, u) => s + u.hp, 0));
        this.healthHistory.red.push(red.reduce((s, u) => s + u.hp, 0));
        if (this.healthHistory.blue.length > 40) { this.healthHistory.blue.shift(); this.healthHistory.red.shift(); }
        this.drawChart();
    }

    drawChart() {
        const w = this.chartCanvas.width, h = this.chartCanvas.height;
        this.chartCtx.clearRect(0, 0, w, h);
        const maxVal = Math.max(...this.healthHistory.blue, ...this.healthHistory.red, 100);
        const step = w / 40;

        [{ data: this.healthHistory.blue, color: '#3b82f6' },
         { data: this.healthHistory.red, color: '#ef4444' }].forEach(({ data, color }) => {
            if (data.length < 2) return;
            this.chartCtx.beginPath();
            this.chartCtx.strokeStyle = color;
            this.chartCtx.lineWidth = 2;
            data.forEach((v, i) => {
                const x = i * step, y = h - (v / maxVal) * (h - 10) - 5;
                i === 0 ? this.chartCtx.moveTo(x, y) : this.chartCtx.lineTo(x, y);
            });
            this.chartCtx.stroke();
        });

        this.chartCtx.fillStyle = 'rgba(255,255,255,0.4)';
        this.chartCtx.font = '10px Inter, sans-serif';
        this.chartCtx.fillText('HP History', 5, 12);
    }
}

// ===== INIT =====
window.onload = () => { new GameEngine(); };
