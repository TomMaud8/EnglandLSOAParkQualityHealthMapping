// Results page js code

// Score category definitions
const activityCategories = ["physical", "nature", "social", "cultural", "environmental"];
const healthCategories = ["anxiety", "asthma", "depression", "diabetes", "hypertension"];
const scoreSelect = document.getElementById("scoreCategorySelect");

// Active page highlight in navigation bar
const path = window.location.pathname;
document.getElementById(path.includes("results") ? "resultsLink" : "mapLink").classList.add("active");

// Button for switching between showing top/lowest 100 ranked lsoas and parks in the tables
let showTop = true;
const tableToggleBtn = document.getElementById("toggleRankingBtn");
tableToggleBtn.addEventListener("click", () => {
    showTop = !showTop;
    tableToggleBtn.textContent = showTop ? "Show Lowest 100" : "Show Top 100";
    updateCharts();
});

// Capitalise first letter helper function
function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// Get cities from dropdown
function getCities() {
    const select = document.getElementById("citySelect");
    return Array.from(select.options).map(option => option.value);
}

// Get the lsoa scores and prescription counts and combine them
async function getLsoaData(city, scoreType, scoreCategory, prescriptionCategory) {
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
        const allScores = {};
        [...activityCategories, ...healthCategories].forEach(category => {
            allScores[category] = +d[category];
        });
        return (lsoa && !isNaN(scoreVal) && match !== undefined)
            ? {
                lsoa,
                name: match.name,
                score: scoreVal,
                burden: match.burden,
                originalBurdenMap: Object.fromEntries(
                    healthCategories.map(category => [category, +prescriptionGeo.features.find(f => f.properties["geography code"]?.trim() === lsoa)?.properties[`o_${category}_quantity_per_capita`] || 0])
                ),
                ...allScores
            }
            : null;

    }).filter(Boolean);
}

// Get park data
async function getParkData(city, scoreType, scoreCategory, prescriptionCategory) {
    const parkPath = `../results/scores/parks/${scoreType === "activity" ? "activities" : "health"}/park_scores_${city}.csv`;
    const zonesPath = `../results/zones/influence_zones_${city}.geojson`;

    const [scoreData, zoneData] = await Promise.all([
        d3.csv(parkPath),
        d3.json(zonesPath)
    ]);

    // Create prescription map for all health categories
    const prescriptionMap = {};
    zoneData.features.forEach(f => {
        const id = f.properties.osm_id;
        if (!prescriptionMap[id]) prescriptionMap[id] = {};
        healthCategories.forEach(category => {
            const val = +f.properties[`o_${category}_quantity_per_capita`];
            if (!isNaN(val)) {
                prescriptionMap[id][category] = val;
            }
        });
    });

    // Return park score data
    return scoreData.map(d => {
        const allScores = {};
        [...activityCategories, ...healthCategories].forEach(category => {
            allScores[category] = +d[category];
        });

        const parkName = d.name || "Unknown";

        return {
            ...allScores,
            prescriptions: prescriptionMap[d.osm_id] || {},
            name: parkName,
            osm_id: d.osm_id
        };
    });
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

    // margins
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
    g.selectAll(".point")
        .data(data)
        .enter().append("circle")
        .attr("class", "point")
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
                .attr("fill", "white")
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
        .attr("stroke", "green")
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "4,2");

    // Regression equation, correlation coefficient, and variance
    svg.append("text")
        .attr("x", svg.node().clientWidth - 28)
        .attr("y", 20)
        .attr("text-anchor", "end")
        .attr("font-size", "16px")
        .attr("font-weight", "bold")
        .attr("fill", "green")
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

// Bar chart rendering
function renderBarChart(container, data, title, xField) {
    const svg = d3.select(container);
    svg.selectAll("*").remove();

    // Margin
    const margin = { top: 50, right: 20, bottom: 50, left: 50 },
        width = svg.node().clientWidth - margin.left - margin.right,
        height = svg.node().clientHeight - margin.top - margin.bottom;

    // Defining groups and subgroups
    const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
    const subgroups = ["lsoa", "park"];
    const groups = data.map(d => d[xField]);

    // Primary x-axis scale - one band per group
    const x0 = d3.scaleBand()
        .domain(groups)
        .range([0, width])
        .padding(0.2);
    // Secondary x-axis scale - one band per subgroup
    const x1 = d3.scaleBand()
        .domain(subgroups)
        .range([0, x0.bandwidth()])
        .padding(0.05);

    // Y-domain calculation
    const allValues = data.flatMap(d => [d.lsoa, d.park]);
    const rawMin = d3.min(allValues);
    const rawMax = d3.max(allValues);
    const yMin = rawMin > 0 ? 0 : rawMin;
    const yMax = rawMax < 0 ? 0 : rawMax;

    const y = d3.scaleLinear()
        .domain([yMin, yMax])
        .range([height, 0])
        .nice();

    const color = d3.scaleOrdinal()
        .domain(subgroups)
        .range(["#1f77b4", "green"]);

    // X-axis
    g.append("g")
        .attr("transform", `translate(0,${height})`)
        .call(d3.axisBottom(x0));

    // Y-axis
    g.append("g")
        .call(d3.axisLeft(y));

    // Draw line at y=0
    g.append("line")
        .attr("x1", 0)
        .attr("x2", width)
        .attr("y1", y(0))
        .attr("y2", y(0))
        .attr("stroke", "#aaa")
        .attr("stroke-width", 1)
        .attr("stroke-dasharray", "2,2");

    // Bars
    g.append("g")
        .selectAll("g")
        .data(data)
        .join("g")
        .attr("transform", d => `translate(${x0(d[xField])},0)`)
        .selectAll("rect")
        .data(d => subgroups.map(key => ({ key, value: d[key] })))
        .join("rect")
        .attr("x", d => x1(d.key))
        .attr("y", d => d.value >= 0 ? y(d.value) : y(0))
        .attr("width", x1.bandwidth())
        .attr("height", d => Math.abs(y(d.value) - y(0)))
        .attr("fill", d => color(d.key));

    // Chart title
    svg.append("text")
        .attr("x", svg.node().clientWidth / 2)
        .attr("y", margin.top / 2)
        .attr("text-anchor", "middle")
        .attr("font-size", "16px")
        .attr("font-weight", "bold")
        .attr("fill", "#f0f0f0")
        .text(title);

    // Legend
    const legend = svg.append("g")
        .attr("transform", `translate(${svg.node().clientWidth - 80}, 10)`);

    legend.selectAll("rect")
        .data(subgroups)
        .enter()
        .append("rect")
        .attr("x", 0)
        .attr("y", (d, i) => i * 18)
        .attr("width", 14)
        .attr("height", 14)
        .attr("fill", d => color(d));

    legend.selectAll("text")
        .data(subgroups)
        .enter()
        .append("text")
        .attr("x", 20)
        .attr("y", (d, i) => i * 18 + 12)
        .attr("fill", "#f0f0f0")
        .style("font-size", "13px")
        .text(d => d === "lsoa" ? "LSOAs" : "Parks");
}

// Get average scores and prescription counts for the selected city
async function getCityAverages(city, scoreType, scoreCategory, prescriptionCategory) {
    // Load data
    const [lsoaData, parkData] = await Promise.all([
        getLsoaData(city, scoreType, scoreCategory, prescriptionCategory),
        getParkData(city, scoreType, scoreCategory, prescriptionCategory)
    ]);

    // Compute average prescription counts for each health burden
    const burdenByCategory = healthCategories.map(category => {
        const lsoaAvg = d3.mean(lsoaData, d => d.originalBurdenMap?.[category]);
        const parkAvg = d3.mean(parkData.map(d => d.prescriptions[category]).filter(v => !isNaN(v)));
        return { category: category, lsoa: lsoaAvg, park: parkAvg };
    });

    // Compute average score for each category
    // Show scores for either activity or health category depending on user selection
    const selectedScoreCategories = scoreType === "activity" ? activityCategories : healthCategories;
    const scoreByCategory = selectedScoreCategories.map(category => {
        const lsoaAvg = d3.mean(lsoaData, d => +d[category]);
        const parkAvg = d3.mean(parkData.map(d => +d[category]));
        return { category: category, lsoa: lsoaAvg, park: parkAvg };
    });

    // Render bar charts
    renderBarChart(
        "#cityAvgBurdenChart",
        burdenByCategory,
        `Average Prescription Burden Per Capita in ${capitalize(city)}`,
        "category"
    );
    renderBarChart(
        "#cityAvgScoreChart",
        scoreByCategory,
        `Average ${capitalize(scoreType)} Scores in ${capitalize(city)}`,
        "category"
    );
}

// Compare average scores and prescription burdens across cities
async function getCityComparisons(scoreType, scoreCategory, prescriptionCategory) {
    // Load data for each city
    const promises = getCities().map(async city => {
        const lsoa = await getLsoaData(city, scoreType, scoreCategory, prescriptionCategory);
        const park = await getParkData(city, scoreType, scoreCategory, prescriptionCategory);

        // Average score across all relevant categories
        const lsoaScoreAvg = d3.mean(lsoa, d => +d[scoreCategory]);
        const parkScoreAvg = d3.mean(park, d => +d[scoreCategory]);

        return {
            city,
            lsoaBurden: d3.mean(lsoa.map(d => d.burden)),
            parkBurden: d3.mean(park.map(d => d.prescriptions[prescriptionCategory])),
            lsoaScore: lsoaScoreAvg,
            parkScore: parkScoreAvg
        };
    });

    // Format results
    const results = await Promise.all(promises);
    const burdenData = results.map(d => ({
        category: d.city,
        lsoa: +d.lsoaBurden,
        park: +d.parkBurden
    }));
    const scoreData = results.map(d => ({
        category: d.city,
        lsoa: +d.lsoaScore,
        park: +d.parkScore
    }));

    // Render bar charts
    renderBarChart(
        "#crossCityBurdenChart",
        burdenData,
        `Average ${capitalize(prescriptionCategory)} Prescriptions Per Capita Across Cities`,
        "category"
    );
    renderBarChart(
        "#crossCityScoreChart",
        scoreData,
        `Average ${capitalize(scoreCategory)} Score Across Cities`,
        "category"
    );
}

// Create the bar charts
function createBarCharts(city, scoreType, scoreCategory, prescriptionCategory) {
    // Selected city bar charts
    getCityAverages(city, scoreType, scoreCategory, prescriptionCategory);
    // Cross-city comparison bar charts
    getCityComparisons(scoreType, scoreCategory, prescriptionCategory);
}

// Create ranking tables
async function createTables(scoreCategory) {
    // Filter elements
    const city = document.getElementById("citySelect").value;
    const scoreType = document.querySelector("input[name='scoreType']:checked").value;
    const prescriptionCategory = document.getElementById("prescriptionCategorySelect").value;

    // Capitalise the first letter of the prescription category values
    const capitalCategory = prescriptionCategory.charAt(0).toUpperCase() + prescriptionCategory.slice(1);
    document.getElementById("lsoaPrescriptionHeader").textContent = `${capitalCategory} Prescription Count Per Capita`;
    document.getElementById("parkPrescriptionHeader").textContent = `Influence Zone Average ${capitalCategory} Prescription Count Per Capita`;
    document.getElementById("currentCategory").textContent = scoreCategory.charAt(0).toUpperCase() + scoreCategory.slice(1);

    // Load and filter lsoa data
    const lsoaData = await getLsoaData(city, scoreType, scoreCategory, prescriptionCategory);
    const sortedLSOAs = [...lsoaData]
        .sort((a, b) => showTop ? b.score - a.score : a.score - b.score)
        .slice(0, 100);
    const lsoaTbody = document.querySelector("#lsoaTable tbody");
    // Create first table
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

    // Load and filter park data
    const parkData = await getParkData(city, scoreType, scoreCategory, prescriptionCategory);
    const validParks = parkData.filter(p => !isNaN(p[scoreCategory]));
    const sortedParks = validParks
        .map(p => ({
            name: p.name || p.osm_id || "Unknown",
            score: +p[scoreCategory],
            burden: +p.prescriptions[prescriptionCategory] || 0
        }))
        .sort((a, b) => showTop ? b.score - a.score : a.score - b.score)
        .slice(0, 100);

    const parkTbody = document.querySelector("#parkTable tbody");
    // Create second table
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
}

// Update scoring options in dropdown depending on which category type is selected
function updateScoreOptions(type) {
    const options = type === "activity" ? activityCategories : healthCategories;
    scoreSelect.innerHTML = options.map(opt =>
        `<option value="${opt}">${opt.charAt(0).toUpperCase() + opt.slice(1)}</option>`
    ).join('');
    scoreSelect.selectedIndex = 0;
}

// Main function to refresh the visualisations
async function updateCharts() {
    const city = document.getElementById("citySelect").value;
    const scoreType = document.querySelector("input[name='scoreType']:checked").value;
    const scoreCategory = document.getElementById("scoreCategorySelect").value;
    const prescriptionCategory = document.getElementById("prescriptionCategorySelect").value;

    const data = await getLsoaData(city, scoreType, scoreCategory, prescriptionCategory);
    // Scatterplot
    createScatterPlot(data, scoreCategory, prescriptionCategory);
    // Bar Charts
    createBarCharts(city, scoreType, scoreCategory, prescriptionCategory);
    // Tables
    createTables(scoreCategory);
}

// Score option update
updateScoreOptions("activity");
document.querySelectorAll("input[name='scoreType']").forEach(el =>
    el.addEventListener("change", e => {
        updateScoreOptions(e.target.value);
        updateCharts();
    })
);

// Update visualisations based on selected filter values
document.getElementById("citySelect").addEventListener("change", updateCharts);
document.getElementById("scoreCategorySelect").addEventListener("change", updateCharts);
document.getElementById("prescriptionCategorySelect").addEventListener("change", updateCharts);
updateCharts();

// Show/hide visualisation information
document.getElementById("toggleVisualisationInfo").addEventListener("click", () => {
    const infoDiv = document.getElementById("visualisationInfo");
    const button = document.getElementById("toggleVisualisationInfo");

    const isVisible = infoDiv.style.display === "block";

    infoDiv.style.display = isVisible ? "none" : "block";
    button.classList.toggle("active", !isVisible);
});
