// Home (map) page js code

// Highlight active page in navigation bar
const path = window.location.pathname;
document.getElementById(path.includes("summary") ? "summaryLink" : "mapLink").classList.add("active");

// Initializing prescription value ranges
// Will be used to get the min/max ranges to show the values in a bar chart
const lsoaPrescriptionRanges = initRange();
const parkPrescriptionRanges = initRange();

// Initial range for the prescription counts - will be updated with actual values
function initRange() {
    return {
        anxiety: [Infinity, -Infinity],
        asthma: [Infinity, -Infinity],
        depression: [Infinity, -Infinity],
        diabetes: [Infinity, -Infinity],
        hypertension: [Infinity, -Infinity]
    };
}

// Leaflet map initialization
const map = L.map("map").setView([53.5, -1.5], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors"
}).addTo(map);

// Load dropdown city list and initialize map with first city
document.addEventListener("DOMContentLoaded", populateCityList);

// TODO - Change it so that the scale goes between -5 and 5 and cap it at each end (figure out colour scale)
// TODO - Change the influence zone prescription burden to average and not total (in influence zone python script)
// TODO - Add legend for zone colouring with high-medium-low labels
// TODO - Make zone colouring consistent with the scoring
// TODO - Organise stylesheets

// LSOA score colour palette using accessible colour scale (red - yellow - blue)
const colourPalette = [
    '#67001f',  // dark red
    '#b2182b',
    '#d6604d',
    '#f4a582',
    '#fddbc7',
    '#fee090',
    '#ffffbf',  // light yellow
    '#fffebe',  // richer yellow
    '#fff28c',  // stronger yellow
    '#e6e6a5',  // transition yellow
    '#d0d1e6',  // pale blue
    '#a6bddb',
    '#74a9cf',
    '#2b8cbe',
    '#045a8d'   // dark blue
];


// Determining the thresholds for the lSOA mapping scores
const colourScale = d3.scaleThreshold()
    .domain([-6.6, -5.5, -4.5, -3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5])
    .range(colourPalette);

// Map numeric score to colour
const getFillColour = score => colourScale(score);

// Utility function to capitalize first letter of a string
function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// Assign zone colours based on prescription count thresholds
function getZoneColour(value, thresholds) {
    if (value <= thresholds[0]) return "#2166ac";      // Blue = low burden
    else if (value <= thresholds[1]) return "#fdae61"; // Yellow = middle
    return "#b2182b";                                  // Red = high burden
}

// Assign bar colour for prescription bars
function getPrescriptionColour(value, min, max) {
    if (isNaN(value)) return "#cccccc";
    if (value <= min) return "#2166ac";
    if (value >= max) return "#b2182b";
    const ratio = (value - min) / (max - min);
    if (ratio < 0.5) {
        return d3.interpolateRgb("#2166ac", "#fdae61")(ratio * 2);
    } else {
        return d3.interpolateRgb("#fdae61", "#b2182b")((ratio - 0.5) * 2);
    }
}

// LSOA initial polygon styling
const lsoaLayer = L.geoJSON(null, {
    style: feature => {
        const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
        const score = parseFloat(feature.properties?.healthScores?.[category]);
        return {
            color: "black",
            weight: 2,
            fillColor: !isNaN(score) ? getFillColour(score) : "#cccccc",
            fillOpacity: 0.7
        };
    },
    onEachFeature: (feature, layer) => {
        feature.layerRef = layer;
        layer.on("click", () => handleLsoaClick(feature));
    }
}).addTo(map);

// Influence zone styling
const influenceZoneLayer = L.geoJSON(null, {
    style: feature => {
        const cat = document.getElementById("healthCategorySelect")?.value;
        const val = parseFloat(feature.properties?.[`o_${cat}_quantity_per_capita`]);
        return {
            color: !isNaN(val) ? getZoneColour(val, influenceZoneColourThresholds) : "gray",
            weight: 2,
            fillOpacity: 0.3
        };
    },
    onEachFeature: (feature, layer) => {
        feature.zoneLayer = layer;
    },
    interactive: false
}).addTo(map);

// Park polygon styling
const parkLayer = L.geoJSON(null, {
    style: {
        color: "black",
        weight: 4,
        fillColor: "green",
        fillOpacity: 1
    }
}).addTo(map);

// State variables
const influenceZones = [];
const parksByOsmId = {};
let intersecting = [], lsoaPoly = null;
let parkActivityScores = {}, parkHealthScores = {};
let allLsoas = [];
let currentCity = null;
let influenceZoneColourThresholds = [0, 0];

// Get the list of supported cities
async function populateCityList() {
    const select = document.getElementById("citySelect");

    // Use the first option as the default city
    const initialCity = select.options[0]?.value;
    if (initialCity) {
        loadCityData(initialCity);
    }

    // Update accordingly when new city is selected
    select.addEventListener("change", () => loadCityData(select.value));
}

// Get all city data for the selected city and update map
async function loadCityData(city) {
    currentCity = city;
    // UI state reset
    lsoaPoly = null;
    intersecting = [];
    document.getElementById("parkInfo").innerHTML = "<em>Click on a LSOA to get information...</em>";
    document.getElementById("parkDetails").style.display = "none";
    document.getElementById("parkDetails").innerHTML = "";
    document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    document.getElementById("toggleParkInfo").disabled = true;
    document.getElementById("clearLsoaSelection").disabled = true;

    // Clear all markers
    if (window.parkMarkers) {
        window.parkMarkers.forEach(m => map.removeLayer(m));
    }
    window.parkMarkers = [];

    // Fetch all GeoJSON and CSV data
    const [lsoaGeo, actScores, hlthScores, zones, parkActs, parkHlths] = await Promise.all([
        fetch(`../osmium_extractor/lsoas_geojson/${city}_lsoas_with_prescriptions.geojson`).then(r => r.json()),
        d3.csv(`../results/scores/lsoas/activities/lsoa_scores_${city}.csv`),
        d3.csv(`../results/scores/lsoas/health/lsoa_scores_${city}.csv`),
        fetch(`../results/zones/influence_zones_${city}.geojson`).then(r => r.json()),
        d3.csv(`../results/scores/parks/activities/park_scores_${city}.csv`),
        d3.csv(`../results/scores/parks/health/park_scores_${city}.csv`)
    ]);

    // Convert arrays to lookup dictionaries
    parkActivityScores = Object.fromEntries(parkActs.map(r => [r.osm_id, r]));
    parkHealthScores = Object.fromEntries(parkHlths.map(r => [r.osm_id, r]));
    const activityMap = Object.fromEntries(actScores.map(r => [r["lsoa_code"].trim(), r]));
    const healthMap = Object.fromEntries(hlthScores.map(r => [r["lsoa_code"].trim(), r]));

    // Combine features with score data
    const transformedFeatures = lsoaGeo.features.map(f => {
        const code = f.properties["geography code"]?.trim();
        if (!code || !activityMap[code] || !healthMap[code]) return null;
        f.properties.lsoa = code;
        f.properties.activityScores = activityMap[code];
        f.properties.healthScores = healthMap[code];
        return f;
    }).filter(Boolean);

    allLsoas = transformedFeatures;

    // Clear features and then update them
    lsoaLayer.clearLayers();
    influenceZoneLayer.clearLayers();
    parkLayer.clearLayers();
    lsoaLayer.addData({ type: "FeatureCollection", features: transformedFeatures });

    // Store park mappings and influence zones
    influenceZones.length = 0;
    zones.features.forEach(f => {
        influenceZones.push(f);
        parksByOsmId[f.properties.osm_id] = f.properties;
    });

    // Update zone colour thresholds
    updateInfluenceZoneColours();

    // Fit map to the loaded LSOAs
    if (transformedFeatures.length > 0) {
        const bounds = L.geoJSON(transformedFeatures).getBounds();
        map.fitBounds(bounds);
    }

    // Make the city lsoa polygons more vivid and the rest of the map dimmed
    const outer = turf.polygon([[
        [-180, -90],
        [180, -90],
        [180, 90],
        [-180, 90],
        [-180, -90]
    ]]);
    let cityOutline = transformedFeatures[0];
    for (let i = 1; i < transformedFeatures.length; i++) {
        cityOutline = turf.union(cityOutline, transformedFeatures[i]);
    }
    const mask = turf.difference(outer, cityOutline);
    if (window.cityMaskLayer) {
        map.removeLayer(window.cityMaskLayer);
    }
    window.cityMaskLayer = L.geoJSON(mask, {
        style: {
            fillColor: "#000",
            fillOpacity: 0.3,
            stroke: false
        },
        interactive: false
    }).addTo(map);


    // Get the min/max prescription values for LSOA scaling
    lsoaGeo.features.forEach(f => {
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const val = parseFloat(f.properties[`o_${k}_quantity_per_capita`] ?? NaN);
            if (!isNaN(val)) {
                lsoaPrescriptionRanges[k][0] = Math.min(lsoaPrescriptionRanges[k][0], val);
                lsoaPrescriptionRanges[k][1] = Math.max(lsoaPrescriptionRanges[k][1], val);
            }
        });
    });

    // Get the min/max prescription values for park influence zone scaling
    zones.features.forEach(f => {
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const val = parseFloat(f.properties[`o_${k}_quantity_per_capita`] ?? NaN);
            if (!isNaN(val)) {
                parkPrescriptionRanges[k][0] = Math.min(parkPrescriptionRanges[k][0], val);
                parkPrescriptionRanges[k][1] = Math.max(parkPrescriptionRanges[k][1], val);
            }
        });
    });

    // Get Leaflet to resize if container changed
    map.invalidateSize();
}

// Handle the click functionality for LSOAs
function handleLsoaClick(feature) {
    // Get LSOA polygon
    console.log("Clicked LSOA feature:", feature);
    lsoaPoly = feature;
    document.getElementById("toggleParkInfo").disabled = false;
    document.getElementById("clearLsoaSelection").disabled = false;

    // Reset park details
    const parkContainer = document.getElementById("parkDetails");
    const parkInfoWasVisible = parkContainer.style.display !== "none";
    parkContainer.innerHTML = "";

    // Reset LSOA layer styles
    lsoaLayer.eachLayer(layer => {
        layer.setStyle({
            color: "black",
            weight: 0.5,
            fillOpacity: 0.7
        });
    });

    // Emphasize selected LSOA
    if (feature.layerRef) {
        feature.layerRef.setStyle({
            color: "black",
            weight: 4,
            fillOpacity: 0.7
        });
        // Bring zones and parks forward
        parkLayer.bringToFront();
        influenceZoneLayer.bringToFront();

        // Delay bringing the selected LSOA to the front
        setTimeout(() => {
            feature.layerRef.bringToFront();
        }, 0);
    }

    // Populate LSOA information section
    const name = feature.properties["lsoa_name"] || feature.properties["LSOA21NM"] || "Unnamed Region";
    const code = feature.properties.lsoa;
    const areaKm2 = (turf.area(feature) / 1e6).toFixed(2);

    const html = [
        `<div class="infoBlock"><h3>${name}</h3>`,
        `<div><strong>LSOA Code:</strong> ${code}</div>`,
        `<div><strong>Area:</strong> ${areaKm2} km²</div></div>`
    ];

    // Show activity scores
    html.push(`<div class="infoBlock"><strong>Activity Scores</strong><br>`);
    Object.entries(feature.properties.activityScores).forEach(([k, v]) => {
        if (k !== 'lsoa_code' && k !== 'lsoa_name' && !k.startsWith("Unnamed")) {
            const val = parseFloat(v);
            if (!isNaN(val)) {
                const pct = ((val + 5) / 10 * 100).toFixed(1);
                html.push(`${capitalize(k)}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getFillColour(val)};"></div></div>`);
            }
        }
    });
    html.push(`</div>`);

    // Show health scores
    html.push(`<div class="infoBlock"><strong>Health Scores</strong><br>`);
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        const val = parseFloat(feature.properties.healthScores?.[k] ?? 0);
        const pct = ((val + 5) / 10 * 100).toFixed(1);
        html.push(`${capitalize(k)}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getFillColour(val)};"></div></div>`);
    });
    html.push(`</div>`);

    // Show prescription burden
    html.push(`<div class="infoBlock"><strong>Prescription Burden (Per Capita)</strong><br>`);
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        const key = `o_${k}_quantity_per_capita`;
        const val = parseFloat(feature.properties[key] ?? 0);
        const [minVal, maxVal] = lsoaPrescriptionRanges[k];
        const pct = (maxVal > minVal) ? ((val - minVal) / (maxVal - minVal) * 100).toFixed(1) : 0;
        html.push(`${capitalize(k)}: ${val.toFixed(2)} prescriptions<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getPrescriptionColour(val, minVal, maxVal)};"></div></div>`);
    });
    html.push(`</div>`);

    const lsoaInfoContainer = document.getElementById("parkInfo");
    lsoaInfoContainer.innerHTML = html.join("");
    lsoaInfoContainer.scrollIntoView({ behavior: "smooth" });

    // Clear previous zones and highlights
    influenceZoneLayer.clearLayers();
    parkLayer.clearLayers();
    // Make sure the intersecting parks have scores
    intersecting = influenceZones.filter(z => {
        const osmId = z.properties.osm_id;
        const hasActivityScore = parkActivityScores.hasOwnProperty(osmId);
        const hasHealthScore = parkHealthScores.hasOwnProperty(osmId);
        return turf.booleanIntersects(z, feature) && (hasActivityScore || hasHealthScore);
    });

    // Clear old park markers
    if (window.parkMarkers) {
        window.parkMarkers.forEach(m => map.removeLayer(m));
    }
    window.parkMarkers = [];

    console.log("Intersecting park features:", intersecting);

    // Show intersecting parks and their influence zones
    intersecting.forEach(z => {
        const parkIndex = intersecting.indexOf(z) + 1;
        const parkCentroid = turf.centroid(z);
        const [lng, lat] = parkCentroid.geometry.coordinates;

        // Add zone geometry
        influenceZoneLayer.addData(z);

        // Fetch park polygons using the OSM ID
        fetch(`../osmium_extractor/parks_geojson/${currentCity}/${z.properties.osm_id}.geojson`)
            .then(r => r.json())
            .then(data => {
                const polys = data.features.filter(f => f.geometry.type.includes("Polygon"));
                polys.forEach(p => parkLayer.addData(p));

                // Add park marker label
                if (polys.length > 0) {
                    const parkCentroid = turf.centroid(polys[0]);
                    const [lng, lat] = parkCentroid.geometry.coordinates;

                    const marker = L.marker([lat, lng], {
                        icon: L.divIcon({
                            className: 'park-number-label',
                            html: `<div class="number-label-box">${parkIndex}<div class="label-arrow"></div></div>`,
                            iconAnchor: [15, 35]
                        })
                    }).addTo(map);

                    window.parkMarkers.push(marker);
                    z.properties._parkIndex = parkIndex;
                }

                // Add park name
                const firstFeatureName = data.features.find(f => f.properties?.name)?.properties.name;
                if (firstFeatureName) {
                    z.properties.name = firstFeatureName;
                }

                // If info panel is already visible, update it accordingly
                if (parkInfoWasVisible) {
                    getParkDetails();
                    parkContainer.style.display = "block";
                    document.getElementById("toggleParkInfo").textContent = "Hide Park Info";
                }
            });
    });
}

// Get park information
function getParkDetails() {
    const container = document.getElementById("parkDetails");
    let parkHtml = "";

    intersecting.forEach(z => {
        const actScores = parkActivityScores[z.properties.osm_id] || {};
        const parkNum = z.properties._parkIndex ?? '?';
        const name = actScores.name || z.properties.osm_id;
        const hlthScores = parkHealthScores[z.properties.osm_id] || {};
        const intersection = turf.intersect(z, lsoaPoly);
        const area = intersection ? (turf.area(intersection) / 1e6).toFixed(3) : "0.000";

        parkHtml += `<div style="display: flex; flex-wrap: wrap; gap: 20px; margin-bottom: 20px;">`;
        parkHtml += `<div class="infoBlock"><h3>${parkNum}. ${name}</h3>LSOA Overlap Area: ${area} km²</div>`;

        // Show activity scores
        parkHtml += `<div class="infoBlock"><strong>Activity Scores</strong><br>`;
        Object.entries(actScores).forEach(([k, v]) => {
            if (k !== 'osm_id' && k !== 'name') {
                const val = parseFloat(v);
                const pct = ((val + 5) / 10 * 100).toFixed(1);
                parkHtml += `${capitalize(k)}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getFillColour(val)};"></div></div>`;
            }
        });
        parkHtml += `</div>`;

        // Show health scores
        parkHtml += `<div class="infoBlock"><strong>Health Scores</strong><br>`;
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const val = parseFloat(hlthScores[k] ?? 0);
            const pct = ((val + 5) / 10 * 100).toFixed(1);
            parkHtml += `${capitalize(k)}: ${val.toFixed(3)}<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getFillColour(val)};"></div></div>`;
        });
        parkHtml += `</div>`;

        // Show influence zone prescription burden
        parkHtml += `<div class="infoBlock"><strong>Average Influence Zone PB (Per Capita)</strong><br>`;
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const key = `o_${k}_quantity_per_capita`;
            const val = parseFloat(z.properties?.[key] ?? 0);
            const [minVal, maxVal] = parkPrescriptionRanges[k];
            const pct = (maxVal > minVal) ? ((val - minVal) / (maxVal - minVal) * 100).toFixed(1) : 0;
            parkHtml += `${capitalize(k)}: ${val.toFixed(2)} prescriptions<br><div class="scoreBarContainer"><div class="scoreBarFill" style="width: ${pct}%; background-color: ${getPrescriptionColour(val, minVal, maxVal)};"></div></div>`;
        });
        parkHtml += `</div>`;

        parkHtml += `</div>`;
    });

    container.innerHTML = parkHtml;

    if (container.style.display !== "none") {
        container.scrollIntoView({ behavior: "smooth" });
    }
}

// Update influence zone colouring
function updateInfluenceZoneColours() {
    const cat = document.getElementById("healthCategorySelect")?.value || "anxiety";
    const propKey = `o_${cat}_quantity_per_capita`;

    // Get all numeric values
    const values = influenceZones.map(f => parseFloat(f.properties?.[propKey])).filter(v => !isNaN(v));
    if (!values.length) return;

    // Set quantiles (33%, 66%, 99%) as colour thresholds
    const sorted = [...values].sort((a, b) => a - b);
    const q1 = sorted[Math.floor(sorted.length / 3)];
    const q2 = sorted[Math.floor((2 * sorted.length) / 3)];
    influenceZoneColourThresholds = [q1, q2];

    // Apply the styling to the layer
    influenceZoneLayer.setStyle(feature => {
        const val = parseFloat(feature.properties?.[propKey]);
        return {
            color: !isNaN(val) ? getZoneColour(val, influenceZoneColourThresholds) : "gray",
            weight: 2,
            fillOpacity: 0.3
        };
    });
}

// Render colour legend labels
const colourLabelsContainer = document.getElementById("colourLabels");
for (let i = -7; i <= 7; i++) {
    const label = document.createElement("span");
    label.textContent = i;
    colourLabelsContainer.appendChild(label);
}

// Update LSOA and zone colouring on new health category selection
const categorySelector = document.getElementById("healthCategorySelect");
categorySelector?.addEventListener("change", () => {
    const cat = categorySelector.value;
    lsoaLayer.eachLayer(layer => {
        const score = parseFloat(layer.feature.properties?.healthScores?.[cat]);
        layer.setStyle({ fillColor: !isNaN(score) ? getFillColour(score) : "#cccccc" });
    });
    updateInfluenceZoneColours();
});

// Show/hide park information on button click
document.getElementById("toggleParkInfo").addEventListener("click", () => {
    // Alert if no LSOA region is selected
    if (!lsoaPoly) {
        alert("Please select an LSOA region first.");
        return;
    }
    const container = document.getElementById("parkDetails");
    if (container.style.display === "none") {
        getParkDetails();
        container.style.display = "block";
        container.scrollIntoView({ behavior: "smooth" });
        document.getElementById("toggleParkInfo").textContent = "Hide Park Info";
    } else {
        container.innerHTML = "";
        container.style.display = "none";
        document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    }
});

// Clear lsoa selection button
document.getElementById("clearLsoaSelection").addEventListener("click", () => {
    lsoaPoly = null;
    intersecting = [];

    // Reset all lsoa polygon styles
    lsoaLayer.eachLayer(layer => {
        layer.setStyle({
            color: "black",
            weight: 2,
            fillOpacity: 0.7
        });
    });

    // Clear all visualization information
    influenceZoneLayer.clearLayers();
    parkLayer.clearLayers();
    if (window.parkMarkers) {
        window.parkMarkers.forEach(m => map.removeLayer(m));
    }
    window.parkMarkers = [];

    // Clear info panels
    document.getElementById("parkInfo").innerHTML = "<em>Click on a LSOA to get information...</em>";
    document.getElementById("parkDetails").innerHTML = "";
    document.getElementById("parkDetails").style.display = "none";

    // Reset buttons
    document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    document.getElementById("toggleParkInfo").disabled = true;
    document.getElementById("clearLsoaSelection").disabled = true;
});


// Show/hide visualization information
document.getElementById("toggleVisualizationInfo").addEventListener("click", () => {
    const infoDiv = document.getElementById("visualizationInfo");
    const button = document.getElementById("toggleVisualizationInfo");
    const isVisible = infoDiv.style.display === "block";
    infoDiv.style.display = isVisible ? "none" : "block";
    button.classList.toggle("active", !isVisible);
});