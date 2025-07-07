// Summary page js code

// Score category definitions
const activityCategories = ["physical", "nature", "social", "cultural", "environmental"];
const healthCategories = ["diabetes", "depression", "anxiety", "asthma", "hypertension"];
const scoreSelect = document.getElementById("scoreCategorySelect");

// Active page highlight in navigation bar
const path = window.location.pathname;
if (path.includes("summary")) {
    document.getElementById("summaryLink").classList.add("active");
} else {
    document.getElementById("mapLink").classList.add("active");
}

// Button for switching between showing top/lowest 100 ranked lsoas and parks in the tables
let showTop = true;
const tableToggleBtn = document.getElementById("toggleRankingBtn");
tableToggleBtn.addEventListener("click", () => {
    showTop = !showTop;
    tableToggleBtn.textContent = showTop ? "Show Lowest 100" : "Show Top 100";
    updateChart();
});

// Capitalize first letter helper function
function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// Get the lsoa scores and prescription counts and combine them
async function loadData(city, scoreType, scoreCategory, prescriptionCategory) {
    const scorePath = `../results/scores/lsoas/${scoreType === "activity" ? "activities" : "health"}/lsoa_scores_${city}.csv`;
    const prescriptionPath = `../osmium_extractor/lsoas_geojson/${city}_lsoas_with_prescriptions.geojson`;
    const [scoreData, prescriptionGeo] = await Promise.all([
        d3.csv(scorePath),
        d3.json(prescriptionPath)
    ]);
    // Map prescription counts by lsoa code
    const prescriptionField = `o_${prescriptionCategory}_quantity_per_capita`;
    const prescriptionMap = {};
    prescriptionGeo.features.forEach(f => {
        const lsoa = f.properties["geography code"]?.trim();
        const name = f.properties["lsoa_name"]?.trim();
        const value = +f.properties[prescriptionField];
        if (lsoa && !isNaN(value)) prescriptionMap[lsoa] = { burden: value, name: name || "Unknown" };
    });
    // Join score and prescription data
    return scoreData.map(d => {
        const lsoa = d.lsoa_code?.trim();
        const scoreVal = +d[scoreCategory];
        const match = prescriptionMap[lsoa];
        return (lsoa && !isNaN(scoreVal) && match !== undefined)
            ? { lsoa, name: match.name, score: scoreVal, burden: match.burden }
            : null;
    }).filter(Boolean);
}

// Compute scatterplot linear regression
// Output linear equation, correlation coefficient, and variance
function computeLinearRegression(data) {
    const n = data.length;
    const sumX = d3.sum(data, d => d.score);
    const sumY = d3.sum(data, d => d.burden);
    const sumXY = d3.sum(data, d => d.score * d.burden);
    const sumX2 = d3.sum(data, d => d.score * d.score);

    // Regression slope and intercept
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;

    // Correlation coefficient and variance
    const meanY = sumY / n;
    const ssTot = d3.sum(data, d => Math.pow(d.burden - meanY, 2));
    const ssRes = d3.sum(data, d => Math.pow(d.burden - (slope * d.score + intercept), 2));
    const rSquared = 1 - (ssRes / ssTot);
    const r = Math.sqrt(Math.abs(rSquared)) * Math.sign(slope);
    const xVals = d3.extent(data, d => d.score);

    return {
        x1: xVals[0],
        y1: slope * xVals[0] + intercept,
        x2: xVals[1],
        y2: slope * xVals[1] + intercept,
        slope,
        intercept,
        rSquared,
        r
    };
}

// Create the scatterplot
function createScatterPlot(data, xLabel, yLabel) {
    const svg = d3.select("#scatterPlot");
    svg.selectAll("*").remove();

    const margin = { top: 30, right: 30, bottom: 50, left: 60 },
        width = svg.node().clientWidth - margin.left - margin.right,
        height = svg.node().clientHeight - margin.top - margin.bottom;

    const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
    const x = d3.scaleLinear().domain(d3.extent(data, d => d.score)).nice().range([0, width]);
    const y = d3.scaleLinear().domain([0, d3.max(data, d => d.burden)]).nice().range([height, 0]);

    // Axes
    g.append("g").attr("transform", `translate(0,${height})`).call(d3.axisBottom(x));
    g.append("g").call(d3.axisLeft(y));

    // Lsoa points
    g.selectAll(".dot")
        .data(data)
        .enter().append("circle")
        .attr("class", "dot")
        .attr("cx", d => x(d.score))
        .attr("cy", d => y(d.burden))
        .attr("r", 4)
        .on("mouseover", function (event, d) {
            g.selectAll(".hover-label").remove();
            g.append("text")
                .attr("class", "hover-label")
                .attr("x", x(d.score) + 6)
                .attr("y", y(d.burden) - 6)
                .text(`${d.name} (${d.lsoa})`)
                .attr("font-size", "12px")
                .attr("font-weight", "bold")
                .attr("fill", "#0077cc")
                .attr("pointer-events", "none");
        })
        .on("mouseout", () => g.selectAll(".hover-label").remove());

    // Regression line
    const reg = computeLinearRegression(data);
    g.append("line")
        .attr("x1", x(reg.x1))
        .attr("y1", y(reg.y1))
        .attr("x2", x(reg.x2))
        .attr("y2", y(reg.y2))
        .attr("stroke", "red")
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "4,2");

    // Regression equation, correlation coefficient, and variance
    svg.append("text")
        .attr("x", svg.node().clientWidth - 28)
        .attr("y", 20)
        .attr("text-anchor", "end")
        .attr("font-size", "16px")
        .attr("font-weight", "bold")
        .attr("fill", "red")
        .text(`y = ${reg.slope.toFixed(2)}x + ${reg.intercept.toFixed(2)} | r = ${reg.r.toFixed(2)} | R² = ${reg.rSquared.toFixed(2)}`);

    // X-axis label
    svg.append("text")
        .attr("class", "axis-label")
        .attr("x", margin.left + width / 2)
        .attr("y", svg.node().clientHeight - 10)
        .style("text-anchor", "middle")
        .style("fill", "#f0f0f0")
        .text(`${capitalize(xLabel)} Score`);

    // Y-axis label
    svg.append("text")
        .attr("class", "axis-label")
        .attr("transform", "rotate(-90)")
        .attr("x", -svg.node().clientHeight / 2)
        .attr("y", 15)
        .style("text-anchor", "middle")
        .style("fill", "#f0f0f0")
        .text(`${capitalize(yLabel)} Prescription Burden Per Capita`);
}

// Update ranking tables
function updateTables(data, scoreCategory) {
    // Get selected options
    const city = document.getElementById("citySelect").value;
    const scoreType = document.querySelector("input[name='scoreType']:checked").value;
    const prescriptionCategory = document.getElementById("prescriptionCategorySelect").value;

    // Update the column headers with the selected options
    const capitalCategory = prescriptionCategory.charAt(0).toUpperCase() + prescriptionCategory.slice(1);
    document.getElementById("lsoaPrescriptionHeader").textContent = `${capitalCategory} Prescription Count Per Capita`;
    document.getElementById("parkPrescriptionHeader").textContent = `Influence Zone Average ${capitalCategory} Prescription Count Per Capita`;
    document.getElementById("currentCategory").textContent = scoreCategory.charAt(0).toUpperCase() + scoreCategory.slice(1);

    // Sort lsoa entries by score and select the top/lowest 100
    const sortedLSOAs = [...data].sort((a, b) => showTop ? b.score - a.score : a.score - b.score).slice(0, 100);
    const lsoaTbody = document.querySelector("#lsoaTable tbody");
    lsoaTbody.innerHTML = "";
    sortedLSOAs.forEach((d, i) => {
        lsoaTbody.innerHTML += `
            <tr>
                <td>${i + 1}</td>
                <td>${d.name}</td>
                <td>${d.score.toFixed(3)}</td>
                <td>${d.burden.toFixed(2)}</td>
            </tr>`;
    });

    // Get park data - park scores and influence zone prescription burden
    const parkPath = `../results/scores/parks/${scoreType === "activity" ? "activities" : "health"}/park_scores_${city}.csv`;
    const zonesPath = `../results/zones/influence_zones_${city}.geojson`;
    const prescriptionField = `o_${prescriptionCategory}_quantity_per_capita`;

    Promise.all([
        d3.csv(parkPath),
        d3.json(zonesPath)
    ]).then(([parkData, zones]) => {
        const parkMap = {};
        zones.features.forEach(f => {
            const id = f.properties.osm_id;
            const val = parseFloat(f.properties[prescriptionField] ?? 0);
            if (!parkMap[id]) parkMap[id] = 0;
            if (!isNaN(val)) parkMap[id] += val;
        });
        // Filter valid park scores and match them to the influence zone prescription burdens
        const validParks = parkData.filter(p => p[scoreCategory] !== undefined && !isNaN(+p[scoreCategory]));
        const sortedParks = validParks
            .map(p => ({
                name: p.name || p.osm_id || "Unknown",
                score: +p[scoreCategory],
                burden: parkMap[p.osm_id] !== undefined ? parkMap[p.osm_id] : 0
            }))
            .sort((a, b) => showTop ? b.score - a.score : a.score - b.score)
            .slice(0, 100);
        // Update the park table
        const parkTbody = document.querySelector("#parkTable tbody");
        parkTbody.innerHTML = "";
        sortedParks.forEach((d, i) => {
            parkTbody.innerHTML += `
                <tr>
                    <td>${i + 1}</td>
                    <td>${d.name}</td>
                    <td>${d.score.toFixed(3)}</td>
                    <td>${d.burden.toFixed(2)}</td>
                </tr>`;
        });
    }).catch(err => {
        console.error("Error loading park data:", err);
    });
}

// Update scoring options in dropdown depending on which category type is selected
function updateScoreOptions(type) {
    const options = type === "activity" ? activityCategories : healthCategories;
    scoreSelect.innerHTML = options.map(opt =>
        `<option value="${opt}">${opt.charAt(0).toUpperCase() + opt.slice(1)}</option>`
    ).join('');
    scoreSelect.selectedIndex = 0;
}

// Main function to refresh the scatterplot and ranking tables
async function updateChart() {
    const city = document.getElementById("citySelect").value;
    const scoreType = document.querySelector("input[name='scoreType']:checked").value;
    const scoreCategory = document.getElementById("scoreCategorySelect").value;
    const prescriptionCategory = document.getElementById("prescriptionCategorySelect").value;

    const data = await loadData(city, scoreType, scoreCategory, prescriptionCategory);
    createScatterPlot(data, scoreCategory, prescriptionCategory);
    updateTables(data, scoreCategory);
}

// Initial setup
updateScoreOptions("activity");
document.querySelectorAll("input[name='scoreType']").forEach(el =>
    el.addEventListener("change", e => {
        updateScoreOptions(e.target.value);
        updateChart();
    })
);

document.getElementById("citySelect").addEventListener("change", updateChart);
document.getElementById("scoreCategorySelect").addEventListener("change", updateChart);
document.getElementById("prescriptionCategorySelect").addEventListener("change", updateChart);
updateChart();

// Show/hide visualization information
document.getElementById("toggleVisualizationInfo").addEventListener("click", () => {
    const infoDiv = document.getElementById("visualizationInfo");
    const button = document.getElementById("toggleVisualizationInfo");

    const isVisible = infoDiv.style.display === "block";

    infoDiv.style.display = isVisible ? "none" : "block";
    button.classList.toggle("active", !isVisible);
});
