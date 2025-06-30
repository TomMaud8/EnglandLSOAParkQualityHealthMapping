
// Highlight the current page in the nav bar
const path = window.location.pathname;
if (path.includes("summary")) {
    document.getElementById("summaryLink").classList.add("active");
} else {
    document.getElementById("mapLink").classList.add("active");
}

const map = L.map("map").setView([53.5, -1.5], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors"
}).addTo(map);

const colorPalette = [
    '#a50026', '#d73027', '#f46d43', '#fdae61', '#fdbf6f',
    '#cccccc', '#e0e0e0', '#b2df8a', '#66bd63', '#1a9850',
    '#006837', '#004529'
];

const colorScale = d3.scaleThreshold()
    .domain([-5, -4, -3, -2, -1, -0.001, 0, 1, 2, 3, 4, 5])
    .range(colorPalette);

const getFillColor = score => colorScale(score);

const lsoaLayer = L.geoJSON(null, {
    style: feature => {
        const selectedCategory = document.getElementById("healthCategorySelect")?.value || "anxiety";
        const score = parseFloat(feature.properties?.healthScores?.[selectedCategory]);
        return {
            color: "black",
            weight: 2,
            fillColor: (typeof score === "number" && !isNaN(score)) ? getFillColor(score) : "#cccccc",
            fillOpacity: 0.5
        };
    },
    onEachFeature: (feature, layer) => {
        feature.layerRef = layer;
        layer.on("click", () => handleLsoaClick(feature));
    }
}).addTo(map);

const influenceZoneLayer = L.geoJSON(null, {
    style: { color: 'blue', weight: 2, fillOpacity: 0.1 },
    interactive: false
}).addTo(map);

const parkHighlightLayer = L.geoJSON(null, {
    style: {
        color: "black",
        weight: 4,
        fillColor: "green",
        fillOpacity: 1
    }
}).addTo(map);

document.getElementById("healthCategorySelect").addEventListener("change", () => {
    const selectedCategory = document.getElementById("healthCategorySelect").value;
    lsoaLayer.eachLayer(layer => {
        const f = layer.feature;
        const score = parseFloat(f.properties?.healthScores?.[selectedCategory]);
        const fillColor = (typeof score === "number" && !isNaN(score)) ? getFillColor(score) : "#cccccc";
        layer.setStyle({ fillColor });
    });
});

const influenceZones = [];
const parksByOsmId = {};
let intersecting = [];
let lsoaPoly = null;
let parkActivityScores = {};
let parkHealthScores = {};
let allLsoas = [];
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

    // Reset UI state
    lsoaPoly = null;
    intersecting = [];
    document.getElementById("parkInfo").innerHTML = "<em>Click on an LSOA region to get information...</em>";
    document.getElementById("parkDetails").style.display = "none";
    document.getElementById("parkDetails").innerHTML = "";
    document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    document.getElementById("toggleParkInfo").disabled = true;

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

    allLsoas = transformedFeatures;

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

function updateParkDetails() {
    const container = document.getElementById("parkDetails");
    let parkHtml = "";

    intersecting.forEach(z => {
        const actScores = parkActivityScores[z.properties.osm_id] || {};
        const name = actScores.name || z.properties.osm_id;
        const hlthScores = parkHealthScores[z.properties.osm_id] || {};
        const intersection = turf.intersect(z, lsoaPoly);
        const area = intersection ? (turf.area(intersection) / 1e6).toFixed(3) : "0.000";
        const influencedLsoas = allLsoas.filter(lsoa => turf.booleanIntersects(lsoa, z));

        parkHtml += `<div style="display: flex; flex-wrap: wrap; gap: 20px; margin-bottom: 20px;">`;
        parkHtml += `<div class="infoBlock"><h3>${name}</h3>LSOA Overlap Area: ${area} km²</div>`;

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

        parkHtml += `<div class="infoBlock"><strong>Influenced LSOAs</strong><br>`;
        parkHtml += `Count: ${influencedLsoas.length}<br></div></div>`;
    });

    container.innerHTML = parkHtml;

    if (container.style.display !== "none") {
        container.scrollIntoView({ behavior: "smooth" });
    }
}

function handleLsoaClick(feature) {
    console.log("Clicked LSOA feature:", feature);

    lsoaPoly = feature;
    document.getElementById("toggleParkInfo").disabled = false;

    const parkContainer = document.getElementById("parkDetails");
    const parkInfoWasVisible = parkContainer.style.display !== "none";
    parkContainer.innerHTML = "";

    lsoaLayer.eachLayer(layer => {
        layer.setStyle({ fillOpacity: 0.5, weight: 2 });
    });

    if (feature.layerRef) {
        feature.layerRef.setStyle({
            fillOpacity: 0.9,
            weight: 4
        });
    }

    const name = feature.properties["LSOA21NM"] || "Unnamed Region";
    const code = feature.properties.lsoa;

    const html = [
        `<div class="infoBlock"><h3>${name}</h3>`,
        `<div><strong>LSOA Code:</strong> ${code}</div>`,
        `<div><strong>Area:</strong> ${(turf.area(feature) / 1e6).toFixed(2)} km²</div></div>`
    ];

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
        Anxiety: 'o_anxiety_quantity_per_capita',
        Asthma: 'o_asthma_quantity_per_capita',
        Depression: 'o_depression_quantity_per_capita',
        Diabetes: 'o_diabetes_quantity_per_capita',
        Hypertension: 'o_hypertension_quantity_per_capita'
    };
    Object.entries(burdenMap).forEach(([label, propKey]) => {
        const val = parseFloat(feature.properties[propKey] ?? 0);
        html.push(`${label}: ${val.toFixed(2)} prescriptions<br>`);
    });
    html.push(`</div>`);

    const lsoaInfoContainer = document.getElementById("parkInfo");
    lsoaInfoContainer.innerHTML = html.join("");
    lsoaInfoContainer.scrollIntoView({ behavior: "smooth" });

    influenceZoneLayer.clearLayers();
    parkHighlightLayer.clearLayers();
    intersecting = influenceZones.filter(z => turf.booleanIntersects(z, feature));
    console.log("Intersecting park features:", intersecting);

    intersecting.forEach(z => {
        influenceZoneLayer.addData(z);
        fetch(`../osmium_extractor/parks_geojson/${currentCity}/${z.properties.osm_id}.geojson`)
            .then(r => r.json())
            .then(data => {
                const polys = data.features.filter(f => f.geometry.type.includes("Polygon"));
                polys.forEach(p => parkHighlightLayer.addData(p));

                const firstFeatureName = data.features.find(f => f.properties?.name)?.properties.name;
                if (firstFeatureName) {
                    z.properties.name = firstFeatureName;
                }

                if (parkInfoWasVisible) {
                    updateParkDetails();
                    parkContainer.style.display = "block";
                    document.getElementById("toggleParkInfo").textContent = "Hide Park Info";
                }
            });
    });
}

document.getElementById("toggleParkInfo").addEventListener("click", () => {
    if (!lsoaPoly) {
        alert("Please select an LSOA region first.");
        return;
    }

    const container = document.getElementById("parkDetails");
    if (container.style.display === "none") {
        updateParkDetails();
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
