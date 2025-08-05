// Index page js code

// Highlight active page in navigation bar
const path = window.location.pathname;
document.getElementById(path.includes("results") ? "resultsLink" : "mapLink").classList.add("active");

// Initialising prescription value ranges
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

// Keep track of selected park ID, park marker and park influence zone layer
// Used for park selection handling
let selectedParkId = null;
let previouslySelectedZone = null;
let selectedParkMarker = null;

// Leaflet map initialisation
const map = L.map("map").setView([53.5, -1.5], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors"
}).addTo(map);

// Load dropdown city list and initialize map with first city
document.addEventListener("DOMContentLoaded", () => {
    populateCityList();
    updateLegendColours();

    // Always disable certain buttons on initial load
    document.getElementById("toggleParkInfo").disabled = true;
    document.getElementById("clearLsoaSelection").disabled = true;
});

// Utility function to capitalise first letter of a string
function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// Main colour function for scores and influence zones
function getColour(value, min = -5, max = 5, reverse = false) {
    if (isNaN(value)) return "#ccc";

    const clamped = Math.max(min, Math.min(max, value));
    const ratio = (clamped - min) / (max - min);

    const darkRed = "#67000d";   // dark red
    const white = "#ffffff";
    const darkBlue = "#08306b";  // dark blue

    const redToWhite = d3.interpolateLab(darkRed, white);
    const whiteToBlue = d3.interpolateLab(white, darkBlue);
    const blueToWhite = d3.interpolateLab(darkBlue, white);
    const whiteToRed = d3.interpolateLab(white, darkRed);

    if (reverse) {
        return ratio < 0.5
            ? blueToWhite(ratio * 2)
            : whiteToRed((ratio - 0.5) * 2);
    } else {
        return ratio < 0.5
            ? redToWhite(ratio * 2)
            : whiteToBlue((ratio - 0.5) * 2);
    }
}

// Set the legend colours
function updateLegendColours() {
    const gradientBar = document.getElementById("colourGradientBar");
    // Smoothness of gradient
    const stops = 100;
    let gradient = "linear-gradient(to right";

    // Set to colours from the getColour function
    for (let i = 0; i <= stops; i++) {
        const score = -5 + (i / stops) * 10;
        const color = getColour(score, -5, 5);
        const pct = (i / stops) * 100;
        gradient += `, ${color} ${pct.toFixed(2)}%`;
    }
    gradient += ")";
    gradientBar.style.background = gradient;
}

// Lsoa polygon layer
const lsoaLayer = L.geoJSON(null, {
    style: feature => {
        const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
        const score = parseFloat(feature.properties?.healthScores?.[category]);
        return {
            color: "black",
            weight: 1,
            fillColor: !isNaN(score) ? getColour(score, -5, 5) : "#cccccc",
            fillOpacity: 0.7
        };
    },
    onEachFeature: (feature, layer) => {
        feature.layerRef = layer;
        layer.on("click", () => handleLsoaClick(feature));
    }
}).addTo(map);

// Influence zone layer
const influenceZoneLayer = L.geoJSON(null, {
    onEachFeature: (feature, layer) => {
        feature.zoneLayer = layer;
    },
    interactive: false
}).addTo(map);

// Park polygon layer
const parkLayer = L.geoJSON(null, {
    style: {
        color: "black",
        weight: 4,
        fillColor: "green",
        fillOpacity: 1
    },
    onEachFeature: (feature, layer) => {
        layer.on("click", e => handleParkClick({ layer, feature }));
    }
}).addTo(map);

// State variables
const influenceZones = [];
const parksByOsmId = {};
let intersecting = [], lsoaPoly = null;
let parkActivityScores = {}, parkHealthScores = {};
let allLsoas = [];
let currentCity = null;

// Get the list of supported cities
async function populateCityList() {
    const select = document.getElementById("citySelect");
    // Update accordingly when new city is selected
    select.addEventListener("change", () => getCityData(select.value));
}

// Get all city data for the selected city and update map
async function getCityData(city) {
    currentCity = city;
    // Display dynamic loading text
    const londonNote = (city.toLowerCase() === "london") ? " (London may take up to 1 minute)" : "";
    document.getElementById("loadingDataText").textContent = `Loading data for ${capitalize(city)}${londonNote}...`;
    document.getElementById("loadingDataText").style.display = "block";
    // UI state reset
    lsoaPoly = null;
    intersecting = [];
    document.getElementById("lsoaInfo").innerHTML = "<em>Click on a LSOA to get information...</em>";
    document.getElementById("parkInfo").style.display = "none";
    document.getElementById("parkInfo").innerHTML = "";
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

    // Fit map to the loaded lsoas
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

    // Reset prescription ranges
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        lsoaPrescriptionRanges[k] = [Infinity, -Infinity];
        parkPrescriptionRanges[k] = [Infinity, -Infinity];
    });

    // Update prescription ranges - get min and max values
    // Used for determining the colours of the score bars and the park influence zones based on prescription volume
    const allFeatures = [...lsoaGeo.features, ...zones.features];
    allFeatures.forEach(f => {
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const val = parseFloat(f.properties[`o_${k}_quantity_per_capita`] ?? NaN);
            if (!isNaN(val)) {
                lsoaPrescriptionRanges[k][0] = Math.min(lsoaPrescriptionRanges[k][0], val);
                lsoaPrescriptionRanges[k][1] = Math.max(lsoaPrescriptionRanges[k][1], val);
                parkPrescriptionRanges[k][0] = lsoaPrescriptionRanges[k][0];
                parkPrescriptionRanges[k][1] = lsoaPrescriptionRanges[k][1];
            }
        });
    });

    // Get Leaflet to resize if container changed
    map.invalidateSize();
    // Hide loading text
    document.getElementById("loadingDataText").style.display = "none";
}

// Get park information
function getParkInfo() {
    const container = document.getElementById("parkInfo");
    let parkHtml = "";

    // Get data for parks that intersect the selected lsoa
    intersecting.forEach(z => {
        const actScores = parkActivityScores[z.properties.osm_id] || {};
        const parkNum = z.properties._parkIndex ?? '?';
        const name = actScores.name || z.properties.osm_id;
        const hlthScores = parkHealthScores[z.properties.osm_id] || {};
        const intersection = turf.intersect(z, lsoaPoly);
        const area = intersection ? (turf.area(intersection) / 1e6).toFixed(3) : "0.000";

        parkHtml += `<div style="display: flex; flex-wrap: wrap; gap: 20px; margin-bottom: 20px;">`;
        parkHtml += `<div class="infoBlock" data-osm-id="${z.properties.osm_id}"><h3>${parkNum}. ${name}</h3>LSOA Overlap Area: ${area} km²</div>`;

        // Show activity scores
        parkHtml += `<div class="infoBlock"><strong>Activity Scores</strong><br>`;
        Object.entries(actScores).forEach(([k, v]) => {
            if (k !== 'osm_id' && k !== 'name') {
                const val = parseFloat(v);
                const pct = ((val + 5) / 10 * 100).toFixed(1);
                parkHtml += `${capitalize(k)}: ${val.toFixed(3)}<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, -5, 5)};"></div></div>`;
            }
        });
        parkHtml += `</div>`;

        // Show health scores
        parkHtml += `<div class="infoBlock"><strong>Health Scores</strong><br>`;
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const val = parseFloat(hlthScores[k] ?? 0);
            const pct = ((val + 5) / 10 * 100).toFixed(1);
            parkHtml += `${capitalize(k)}: ${val.toFixed(3)}<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, -5, 5)};"></div></div>`;
        });
        parkHtml += `</div>`;

        // Show influence zone prescription burden
        parkHtml += `<div class="infoBlock"><strong>Average Influence Zone PB (Per Capita)</strong><br>`;
        ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
            const key = `o_${k}_quantity_per_capita`;
            const val = parseFloat(z.properties?.[key] ?? 0);
            const [minVal, maxVal] = parkPrescriptionRanges[k];
            const pct = (maxVal > minVal) ? ((val - minVal) / (maxVal - minVal) * 100).toFixed(1) : 0;
            parkHtml += `${capitalize(k)}: ${val.toFixed(2)} prescriptions<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, minVal, maxVal, true)};"></div></div>`;
        });
        parkHtml += `</div>`;
        parkHtml += `</div>`;
    });

    container.innerHTML = parkHtml;

    if (container.style.display !== "none") {
        container.scrollIntoView({ behavior: "smooth" });
    }
}

// Handle the click functionality for lsoas
function handleLsoaClick(feature) {
    // Get lsoa polygon
    console.log("Clicked LSOA feature:", feature);
    lsoaPoly = feature;
    document.getElementById("toggleParkInfo").disabled = false;
    document.getElementById("clearLsoaSelection").disabled = false;

    // Reset park details
    resetParkSelectionHighlight();
    const parkContainer = document.getElementById("parkInfo");
    const parkInfoWasVisible = parkContainer.style.display !== "none";
    parkContainer.innerHTML = "";

    // Reset lsoa layer styles
    lsoaLayer.eachLayer(layer => {
        layer.setStyle({
            color: "black",
            weight: 0.5,
            fillOpacity: 0.7,
            fillColor: "#ffffff00"
        });
    });

    // Emphasize selected lsoa
    if (feature.layerRef) {
        const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
        const score = parseFloat(feature.properties?.healthScores?.[category]);
        feature.layerRef.setStyle({
            color: "black",
            weight: 4,
            fillOpacity: 0.9,
            fillColor: !isNaN(score) ? getColour(score, -5, 5) : "#cccccc"
        });
        // Bring zones and parks forward
        parkLayer.bringToFront();
        influenceZoneLayer.bringToFront();
        // Delay bringing the selected lsoa to the front
        setTimeout(() => {
            feature.layerRef.bringToFront();
        }, 0);
    }

    // Populate lsoa information section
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
                html.push(`${capitalize(k)}: ${val.toFixed(3)}<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, -5, 5)};"></div></div>`);
            }
        }
    });
    html.push(`</div>`);

    // Show health scores
    html.push(`<div class="infoBlock"><strong>Health Scores</strong><br>`);
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        const val = parseFloat(feature.properties.healthScores?.[k] ?? 0);
        const pct = ((val + 5) / 10 * 100).toFixed(1);
        html.push(`${capitalize(k)}: ${val.toFixed(3)}<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, -5, 5)};"></div></div>`);
    });
    html.push(`</div>`);

    // Show prescription burden
    html.push(`<div class="infoBlock"><strong>Prescription Burden (Per Capita)</strong><br>`);
    ['anxiety','asthma','depression','diabetes','hypertension'].forEach(k => {
        const key = `o_${k}_quantity_per_capita`;
        const val = parseFloat(feature.properties[key] ?? 0);
        const [minVal, maxVal] = lsoaPrescriptionRanges[k];
        const pct = (maxVal > minVal) ? ((val - minVal) / (maxVal - minVal) * 100).toFixed(1) : 0;
        html.push(`${capitalize(k)}: ${val.toFixed(2)} prescriptions<br><div class="progressBarContainer"><div class="progressBarFill" style="width: ${pct}%; background-color: ${getColour(val, minVal, maxVal, true)};"></div></div>`);
    });
    html.push(`</div>`);

    const lsoaInfoContainer = document.getElementById("lsoaInfo");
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
        if (!map.hasLayer(influenceZoneLayer)) {
            influenceZoneLayer.addTo(map);
        }
        // Add zone geometry
        const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
        const val = parseFloat(z.properties?.[`o_${category}_quantity_per_capita`] ?? NaN);
        const [minVal, maxVal] = parkPrescriptionRanges[category];
        const zoneStyle = {
            color: !isNaN(val) ? getColour(val, minVal, maxVal, true) : "gray",
            weight: 4,
            fillOpacity: 0.7
        };

        const zoneFeature = L.geoJSON(z, {
            style: zoneStyle,
            interactive: false
        });
        zoneFeature.eachLayer(layer => influenceZoneLayer.addLayer(layer));

        // Fetch park polygons using the osm id
        fetch(`../osmium_extractor/parks_geojson/${currentCity}/${z.properties.osm_id}.geojson`)
            .then(r => r.json())
            .then(data => {
                const polys = data.features.filter(f => f.geometry.type.includes("Polygon"));
                polys.forEach(p => {
                    if (!p.properties) p.properties = {};
                    p.properties.osm_id = z.properties.osm_id;
                    p.properties.name = z.properties.name;

                    const layer = L.geoJSON(p, {
                        style: {
                            color: "black",
                            weight: 4,
                            fillColor: "green",
                            fillOpacity: 1
                        }
                    });

                    layer.eachLayer(l => {
                        l.on("click", e => handleParkClick({ layer: l, feature: p }));
                        parkLayer.addLayer(l);
                    });
                });

                // Add park marker label
                if (polys.length > 0) {
                    const parkCentroid = turf.centroid(polys[0]);
                    const [lng, lat] = parkCentroid.geometry.coordinates;

                    const marker = L.marker([lat, lng], {
                        icon: L.divIcon({
                            className: 'parkNumberLabel',
                            html: `<div class="numberLabelBox">${parkIndex}<div class="labelArrow"></div></div>`,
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
                    getParkInfo();
                    parkContainer.style.display = "block";
                    document.getElementById("toggleParkInfo").textContent = "Hide Park Info";
                }
            });
    });
}

// Update influence zone colouring
function updateInfluenceZoneColours() {
    const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
    const propKey = `o_${category}_quantity_per_capita`;

    // Get all numeric values
    const values = influenceZones.map(f => parseFloat(f.properties?.[propKey])).filter(v => !isNaN(v));
    if (!values.length) return;
    const [minVal, maxVal] = parkPrescriptionRanges[category];
    influenceZoneLayer.setStyle(feature => {
        const val = parseFloat(feature.properties?.[propKey]);
        return {
            color: !isNaN(val) ? getColour(val, minVal, maxVal, true) : "gray",
            weight: 4,
            fillOpacity: 0.7
        };
    });
}

// Handle park selection
// Emphasizes park zone and park information
function handleParkClick(e) {
    // Park variables
    const layer = e.layer;
    const feature = layer.feature;
    const parkId = feature?.properties?.osm_id;
    selectedParkId = parkId;

    // Get selected health category and prescription range
    const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
    const propKey = `o_${category}_quantity_per_capita`;
    const [minVal, maxVal] = parkPrescriptionRanges[category];

    // Restore previously selected zone styling
    if (previouslySelectedZone && previouslySelectedZone.feature) {
        const prevVal = parseFloat(previouslySelectedZone.feature.properties?.[propKey]);
        const prevColor = !isNaN(prevVal) ? getColour(prevVal, minVal, maxVal, true) : "gray";
        previouslySelectedZone.setStyle({
            color: prevColor,
            weight: 4,
            fillOpacity: 0.5,
            fillColor: prevColor
        });
        map.removeLayer(previouslySelectedZone);
        map.addLayer(previouslySelectedZone);
        lsoaLayer.bringToFront();
    }

    // Reset all zones to original colours and emphasize the selected one
    influenceZoneLayer.eachLayer(layer => {
        const id = layer.feature?.properties?.osm_id;
        const val = parseFloat(layer.feature?.properties?.[propKey]);
        const fillColor = !isNaN(val) ? getColour(val, minVal, maxVal, true) : "gray";
        const isSelected = id === parkId;
        const style = {
            color: isSelected ? "black" : fillColor,
            weight: 4,
            fillOpacity: 0.7,
            fillColor: fillColor
        };
        layer.setStyle(style);

        if (isSelected) {
            previouslySelectedZone = layer;
        }
    });

    // Layer reordering
    // Bring selected park influence zone the front otherwise keep lsoa region in front
    lsoaLayer.bringToFront();
    if (previouslySelectedZone) previouslySelectedZone.bringToFront();
    parkLayer.bringToFront();

    // Highlight selected park block
    highlightSelectedParkBlock();

    // Reset park markers
    if (window.parkMarkers) {
        window.parkMarkers.forEach(marker => {
            const el = marker.getElement();
            if (el) {
                el.style.backgroundColor = "white";
                el.style.color = "black";
                el.classList.remove("selectedParkMarker");
            }
        });
    }

    // Emphasize selected park's marker
    const selectedPark = intersecting.find(z => z.properties.osm_id === parkId);
    if (selectedPark) {
        const parkNum = selectedPark.properties._parkIndex;
        // Highlight marker
        if (window.parkMarkers) {
            window.parkMarkers.forEach(marker => {
                const el = marker.getElement();
                if (el && marker.getElement().innerText.trim() === String(parkNum)) {
                    el.style.backgroundColor = "green";
                    el.style.color = "white";
                    el.classList.add("selectedParkMarker");
                }
            });
        }
    }
}

// Highlight the selected park's block in park info panel
function highlightSelectedParkBlock() {
    if (!selectedParkId) return;
    document.querySelectorAll("#parkInfo > div").forEach(block => {
        block.classList.remove("selectedParkBlock");
        if (block.querySelector(`.infoBlock[data-osm-id='${selectedParkId}']`)) {
            block.classList.add("selectedParkBlock");
        }
    });
}

// Reset selected park's zone styling
function resetParkSelectionHighlight() {
    selectedParkId = null;
    const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
    const propKey = `o_${category}_quantity_per_capita`;
    const [minVal, maxVal] = parkPrescriptionRanges[category];

    influenceZoneLayer.eachLayer(layer => {
        const val = parseFloat(layer.feature?.properties?.[propKey]);
        const fillColor = !isNaN(val) ? getColour(val, minVal, maxVal, true) : "gray";
        layer.setStyle({
            color: fillColor,
            weight: 4,
            fillOpacity: 0.7,
            fillColor: fillColor
        });
    });

    // Restore correct layer order
    lsoaLayer.bringToFront();
    parkLayer.bringToFront();
    // Clear zone selection
    previouslySelectedZone = null;

    // Reset marker styles
    if (window.parkMarkers) {
        window.parkMarkers.forEach(marker => {
            const el = marker.getElement();
            if (el) {
                el.style.backgroundColor = "white";
                el.style.color = "black";
                el.classList.remove("selectedParkMarker");
            }
        });
    }

    // Remove park info block highlight
    document.querySelectorAll("#parkInfo > div").forEach(block => {
        block.classList.remove("selectedParkBlock");
    });
}

// Score labels
const scoreLabels = document.getElementById("colourLabelsScores");
scoreLabels.innerHTML = "";
["-5", "-4", "-3", "-2", "-1", "0", "1", "2", "3", "4", "5"].forEach(val => {
    const span = document.createElement("span");
    span.textContent = val;
    scoreLabels.appendChild(span);
});

// Prescription count labels
const prescriptionLabels = document.getElementById("colourLabelsPrescriptions");
prescriptionLabels.innerHTML = "";
["High", "Average", "Low"].forEach(label => {
    const span = document.createElement("span");
    span.textContent = label;
    prescriptionLabels.appendChild(span);
});

// Update lsoa and zone colouring on new health category selection
const categorySelector = document.getElementById("healthCategorySelect");
categorySelector?.addEventListener("change", () => {
    const category = categorySelector.value;
    lsoaLayer.eachLayer(layer => {
        const score = parseFloat(layer.feature.properties?.healthScores?.[category]);
        const fillColor = !isNaN(score) ? getColour(score, -5, 5) : "#cccccc";
        // If lsoa is selected keep all other lsoa regions transparent
        const isSelected = lsoaPoly && lsoaPoly.properties.lsoa === layer.feature.properties.lsoa;
        layer.setStyle({
            fillColor,
            fillOpacity: isSelected ? 0.9 : (lsoaPoly ? 0 : 0.7),
            weight: isSelected ? 4 : 1,
            color: "black"
        });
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
    const container = document.getElementById("parkInfo");
    if (container.style.display === "none") {
        getParkInfo();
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

    // Clear park highlight
    resetParkSelectionHighlight();

    // Reset all lsoa polygon styles
    const category = document.getElementById("healthCategorySelect")?.value || "anxiety";
    lsoaLayer.eachLayer(layer => {
        const score = parseFloat(layer.feature.properties?.healthScores?.[category]);
        layer.setStyle({
            color: "black",
            weight: 1,
            fillOpacity: 0.7,
            fillColor: !isNaN(score) ? getColour(score, -5, 5) : "#cccccc"
        });
    });

    // Clear all visualisation information
    influenceZoneLayer.clearLayers();
    parkLayer.clearLayers();
    if (window.parkMarkers) {
        window.parkMarkers.forEach(m => map.removeLayer(m));
    }
    window.parkMarkers = [];

    // Clear info panels
    document.getElementById("lsoaInfo").innerHTML = "<em>Click on a LSOA to get information...</em>";
    document.getElementById("parkInfo").innerHTML = "";
    document.getElementById("parkInfo").style.display = "none";

    // Reset buttons
    document.getElementById("toggleParkInfo").textContent = "Show Park Info";
    document.getElementById("toggleParkInfo").disabled = true;
    document.getElementById("clearLsoaSelection").disabled = true;
});

// Apply selected park info highlight
const parkInfoToggle = document.getElementById("toggleParkInfo");
if (parkInfoToggle) {
    parkInfoToggle.addEventListener("click", () => {
        setTimeout(() => highlightSelectedParkBlock(), 50);
    });
}

// Show/hide visualisation information
document.getElementById("toggleVisualisationInfo").addEventListener("click", () => {
    const infoDiv = document.getElementById("visualisationInfo");
    const button = document.getElementById("toggleVisualisationInfo");
    const isVisible = infoDiv.style.display === "block";
    infoDiv.style.display = isVisible ? "none" : "block";
    button.classList.toggle("active", !isVisible);
});






