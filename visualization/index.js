// app.js

const map = L.map("map").setView([53.5, -1.5], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors"
}).addTo(map);

const colorPalette = [
    '#a50026', '#d73027', '#f46d43', '#fdae61',
    '#cccccc', '#cccccc', '#a6d96a', '#66bd63',
    '#1a9850', '#006837', '#004529'
];
const colorScale = d3.scaleThreshold()
    .domain([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4])
    .range(colorPalette);
const getFillColor = score => colorScale(score);

const lsoaLayer = L.geoJSON(null, {
    style: feature => {
        const score = feature.properties?.health_avg;
        return {
            color: "black",
            weight: 2,
            fillColor: (typeof score === "number" && !isNaN(score)) ? getFillColor(score) : "#cccccc",
            fillOpacity: 0.5
        };
    },
    onEachFeature: (feature, layer) => {
        layer.on("click", () => handleLsoaClick(feature));
    }
}).addTo(map);

const influenceZoneLayer = L.geoJSON(null, {
    style: { color: 'blue', weight: 2, fillOpacity: 0.1 },
    interactive: false
}).addTo(map);

const parkHighlightLayer = L.geoJSON(null, {
    style: { color: 'green', weight: 2, fillOpacity: 0.4 }
}).addTo(map);

const influenceZones = [];
const parksByOsmId = {};
let intersecting = [];
let lsoaPoly = null;
let parkActivityScores = {};
let parkHealthScores = {};
let currentCity = null;

async function populateCityList() {
    const select = document.getElementById("citySelect");
    const cities = ["london", "manchester", "birmingham", "leeds", "bristol", "liverpool", "sheffield", "newcastle", "nottingham"];
    cities.forEach(city => {
        const opt = document.createElement("option");
        opt.value = city;
        opt.textContent = city.charAt(0).toUpperCase() + city.slice(1);
        select.appendChild(opt);
    });
    loadCityData(cities[0]);
    select.addEventListener("change", () => loadCityData(select.value));
}

async function loadCityData(city) {
    currentCity = city;
    document.getElementById("parkDetails").style.display = "none";

    const [lsoaGeo, actScores, hlthScores, zones, parkActs, parkHlths] = await Promise.all([
        fetch(`../osmium_extractor/lsoas_geojson/${city}_lsoas_with_prescriptions.geojson`).then(r => r.json()),
        d3.csv(`../results/scores/lsoas/activities/lsoa_scores_${city}.csv`),
        d3.csv(`../results/scores/lsoas/health/lsoa_scores_${city}.csv`),
        fetch(`../results/zones/influence_zones_${city}.geojson`).then(r => r.json()),
        d3.csv(`../results/scores/parks/activities/park_scores_${city}.csv`),
        d3.csv(`../results/scores/parks/health/park_scores_${city}.csv`)
    ]);

    parkActivityScores = Object.fromEntries(parkActs.map(r => [r.osm_id, r]));
    parkHealthScores = Object.fromEntries(parkHlths.map(r => [r.osm_id, r]));

    const actMap = Object.fromEntries(actScores.map(r => [r["lsoa_code"].trim(), r]));
    const hlthMap = Object.fromEntries(hlthScores.map(r => [r["lsoa_code"].trim(), r]));

    const transformedFeatures = lsoaGeo.features.map(f => {
        const code = f.properties["geography code"]?.trim();
        if (!code || !actMap[code] || !hlthMap[code]) return null;

        f.properties.lsoa = code;
        f.properties.activityScores = actMap[code];
        f.properties.healthScores = hlthMap[code];

        const keys = ['anxiety','asthma','depression','diabetes','hypertension'];
        const scores = keys.map(k => parseFloat(f.properties.healthScores[k] ?? NaN)).filter(v => !isNaN(v));
        f.properties.health_avg = scores.length ? scores.reduce((a,b) => a+b, 0) / scores.length : null;
        return f;
    }).filter(Boolean);

    lsoaLayer.clearLayers();
    influenceZoneLayer.clearLayers();
    parkHighlightLayer.clearLayers();
    lsoaLayer.addData({ type: "FeatureCollection", features: transformedFeatures });

    influenceZones.length = 0;
    zones.features.forEach(f => {
        influenceZones.push(f);
        parksByOsmId[f.properties.osm_id] = f.properties;
    });

    if (transformedFeatures.length > 0) {
        const bounds = L.geoJSON(transformedFeatures).getBounds();
        map.fitBounds(bounds);
    }

    map.invalidateSize();
}

function handleLsoaClick(feature) {
    lsoaPoly = feature;
    document.getElementById("parkDetails").style.display = "none";

    const html = [`<div class="infoBlock"><h3>LSOA: ${feature.properties.lsoa}</h3>`];
    html.push(`<div><strong>Area:</strong> ${(turf.area(feature) / 1e6).toFixed(2)} km²</div></div>`);

    html.push(`<div class="infoBlock"><strong>Activity Scores</strong><br>`);
    Object.entries(feature.properties.activityScores).forEach(([k, v]) => {
        if (k !== 'lsoa_code') {
            const val = parseFloat(v);
            const pct = ((val + 5) / 10 * 100).toFixed(1);
            html.push(`${k}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%;"></div></div>`);
        }
    });
    html.push(`</div>`);

    html.push(`<div class="infoBlock"><strong>Health Scores</strong><br>`);
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        const val = parseFloat(feature.properties.healthScores?.[k] ?? 0);
        const pct = ((val + 5) / 10 * 100).toFixed(1);
        html.push(`${k}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%;"></div></div>`);
    });
    html.push(`</div>`);

    html.push(`<div class="infoBlock"><strong>Prescription Burden (per capita)</strong><br>`);
    const burdenMap = {
        anxiety: 'o_anxiety_quantity_per_capita',
        asthma: 'o_asthma_quantity_per_capita',
        depression: 'o_depression_quantity_per_capita',
        diabetes: 'o_diabetes_quantity_per_capita',
        hypertension: 'o_hypertension_quantity_per_capita'
    };
    Object.entries(burdenMap).forEach(([label, propKey]) => {
        const val = parseFloat(feature.properties[propKey] ?? 0);
        html.push(`${label}: ${val.toFixed(2)} prescriptions<br>`);
    });
    html.push(`</div>`);

    document.getElementById("parkInfo").innerHTML = html.join("");

    influenceZoneLayer.clearLayers();
    parkHighlightLayer.clearLayers();
    intersecting = influenceZones.filter(z => turf.booleanIntersects(z, feature));
    intersecting.forEach(z => {
        influenceZoneLayer.addData(z);
        fetch(`../osmium_extractor/parks_geojson/${currentCity}/${z.properties.osm_id}.geojson`)
            .then(r => r.json())
            .then(data => {
                const polys = data.features.filter(f => f.geometry.type.includes("Polygon"));
                polys.forEach(p => parkHighlightLayer.addData(p));
            });
    });
}

document.getElementById("toggleParkInfo").addEventListener("click", () => {
    const container = document.getElementById("parkDetails");
    if (container.style.display === "none") {
        let parkHtml = "";
        intersecting.forEach(z => {
            const name = z.properties.name || z.properties.osm_id;
            const actScores = parkActivityScores[z.properties.osm_id] || {};
            const hlthScores = parkHealthScores[z.properties.osm_id] || {};
            const intersection = turf.intersect(z, lsoaPoly);
            const area = intersection ? (turf.area(intersection) / 1e6).toFixed(3) : "0.000";

            parkHtml += `<div style="display: flex; flex-wrap: wrap; gap: 20px; margin-bottom: 20px;">`;

            parkHtml += `<div class="infoBlock"><h3>${name}</h3>`;
            parkHtml += `Overlap Area: ${area} km²</div>`;

            parkHtml += `<div class="infoBlock"><strong>Activity Scores</strong><br>`;
            Object.entries(actScores).forEach(([k, v]) => {
                if (k !== 'osm_id' && k !== 'name') {
                    const val = parseFloat(v);
                    const pct = ((val + 5) / 10 * 100).toFixed(1);
                    parkHtml += `${k}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%;"></div></div>`;
                }
            });
            parkHtml += `</div>`;

            parkHtml += `<div class="infoBlock"><strong>Health Scores</strong><br>`;
            ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
                const val = parseFloat(hlthScores[k] ?? 0);
                const pct = ((val + 5) / 10 * 100).toFixed(1);
                parkHtml += `${k}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%;"></div></div>`;
            });
            parkHtml += `</div>`;

            parkHtml += `</div>`;
        });
        container.innerHTML = parkHtml;
        container.style.display = "block";
        container.scrollIntoView({ behavior: "smooth" });
        document.getElementById("toggleParkInfo").textContent = "Hide Park Info";
    } else {
        container.innerHTML = "";
        container.style.display = "none";
        document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    }
});

populateCityList();
