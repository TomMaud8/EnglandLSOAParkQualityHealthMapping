// Case study regressions_1 js file
// Compares prescription outcomes against lsoa scores, as well as the other key socioeconomic factors

// Main setup
const cities = ["london", "birmingham", "manchester", "liverpool", "leeds"];
const citySelect = document.getElementById("citySelect");
const xAxisSelect = document.getElementById("xAxisSelect");
const prescriptionCategories = ["anxiety", "asthma", "depression", "diabetes", "hypertension"];

// First letter capitalisation helper function
function capitalise(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// Get city lsoa data
async function getCityData(city, prescriptionCategory) {
    // Load and join data from different sources
    // Lsoa scores
    const scorePath = `../results/scores/lsoas/health/lsoa_scores_${city}.csv`;
    // Lsoa geographies and prescription outcome values
    const geoPath = `../osmium_extractor/lsoas_geojson/${city}_lsoas_with_prescriptions.geojson`;
    // Lsoa socioeconomic variable values
    const socioPath = `../case_study/data/${city}_lsoas_data.csv`;

    const [scoreData, geoData, socioData] = await Promise.all([
        d3.csv(scorePath),
        d3.json(geoPath),
        d3.csv(socioPath)
    ]);

    const prescriptionField = `o_${prescriptionCategory}_quantity_per_capita`;

    // Map lsoa codes to names and corresponding prescription burdens
    const geoMap = {};
    geoData.features.forEach(f => {
        const lsoa = f.properties["geography code"]?.trim();
        geoMap[lsoa] = {
            name: f.properties["lsoa_name"]?.trim() || "Unknown",
            burden: +f.properties[prescriptionField]
        };
    });

    // Map lsoa codes to socio values
    const socioMap = {};
    socioData.forEach(d => {
        const lsoa = d["geography code"]?.trim();
        socioMap[lsoa] = {
            income: +d["c_net annual income"],
            unemployment: +d["c_percent unemployed"],
            deprivation: +d["c_percent households not deprived in any dimension"]
        };
    });

    // Combine data
    // For each entry in the scoring data, find the corresponding values in the geo and socio mappings
    return scoreData.map(d => {
        const lsoa = d.lsoa_code?.trim();
        const geo = geoMap[lsoa];
        const socio = socioMap[lsoa];
        if (!lsoa || !geo || !socio || isNaN(geo.burden)) return null;
        return {
            lsoa,
            name: geo.name,
            burden: geo.burden,
            score: +d[prescriptionCategory],
            income: socio.income,
            unemployment: socio.unemployment,
            deprivation: socio.deprivation
        };
    }).filter(d => d && !isNaN(d.burden));
}

// Load and merge data from all cities for a give prescription category
// This is to show the data for all cities at once as an additional option
async function getAllCityCategoryData(prescriptionCategory) {
    const all = await Promise.all(cities.map(city => getCityData(city, prescriptionCategory)));
    return all.flat();
}

// Compute linear regression
function computeLinearRegression(data, xKey, yKey) {
    const n = data.length;
    const sumX = d3.sum(data, d => d[xKey]);
    const sumY = d3.sum(data, d => d[yKey]);
    const sumXY = d3.sum(data, d => d[xKey] * d[yKey]);
    const sumX2 = d3.sum(data, d => d[xKey] * d[xKey]);

    // Regression slope and intercept
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;

    // Correlation coefficient and variance
    const meanY = sumY / n;
    const ssTot = d3.sum(data, d => Math.pow(d[yKey] - meanY, 2));
    const ssRes = d3.sum(data, d => Math.pow(d[yKey] - (slope * d[xKey] + intercept), 2));
    const rSquared = 1 - (ssRes / ssTot);
    const r = Math.sqrt(Math.abs(rSquared)) * Math.sign(slope);

    const xVals = d3.extent(data, d => d[xKey]);
    return {
        x1: xVals[0],
        y1: slope * xVals[0] + intercept,
        x2: xVals[1],
        y2: slope * xVals[1] + intercept,
        slope, intercept, r, rSquared
    };
}

// Create the scatterplot
function createScatterplot(container, data, xKey, xLabel, yLabel, title) {
    const margin = { top: 40, right: 30, bottom: 50, left: 60 },
        width = 350,
        height = 250;

    const svg = container.append("div")
        .attr("class", "plot-box")
        .append("svg")
        .attr("width", width + margin.left + margin.right)
        .attr("height", height + margin.top + margin.bottom)
        .append("g")
        .attr("transform", `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain(d3.extent(data, d => d[xKey])).nice().range([0, width]);
    const y = d3.scaleLinear().domain([0, d3.max(data, d => d.burden)]).nice().range([height, 0]);

    // Axes
    svg.append("g").attr("transform", `translate(0,${height})`).call(d3.axisBottom(x));
    svg.append("g").call(d3.axisLeft(y));

    // Lsoa points
    svg.selectAll(".point")
        .data(data)
        .enter().append("circle")
        .attr("class", "point")
        .attr("cx", d => x(d[xKey]))
        .attr("cy", d => y(d.burden))
        .attr("r", 3.5)
        .attr("fill", "steelblue")
        .attr("opacity", 0.7);

    // Regression line
    const reg = computeLinearRegression(data, xKey, "burden");
    svg.append("line")
        .attr("x1", x(reg.x1)).attr("y1", y(reg.y1))
        .attr("x2", x(reg.x2)).attr("y2", y(reg.y2))
        .attr("stroke", "yellow")
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "4,2");

    // Only show the correlation coefficient to reduce complexity
    svg.append("text")
        .attr("x", width)
        .attr("y", -10)
        .attr("text-anchor", "end")
        .attr("font-size", "14px")
        .attr("fill", "yellow")
        .text(`${title}: r = ${reg.r.toFixed(2)}`);

    // X-axis label
    svg.append("text")
        .attr("x", width / 2)
        .attr("y", height + 40)
        .attr("text-anchor", "middle")
        .attr("fill", "#f0f0f0")
        .text(xLabel);

    // Y-axis label
    svg.append("text")
        .attr("transform", "rotate(-90)")
        .attr("x", -height / 2)
        .attr("y", -40)
        .attr("text-anchor", "middle")
        .attr("fill", "#f0f0f0")
        .text("Prescription Burden Per Capita");
}

// Update charts depending on selected city
// Create five scatterplots - one per prescription for the selected city
async function updateCharts() {
    const city = citySelect.value;
    const xKey = xAxisSelect.value;
    const xLabel = xAxisSelect.options[xAxisSelect.selectedIndex].text;

    const container = d3.select("#scatterContainer");
    container.selectAll(".plot-box").remove();

    for (const prescription of prescriptionCategories) {
        const data = (city === "all")
            ? await getAllCityCategoryData(prescription)
            : await getCityData(city, prescription);

        const filtered = data.filter(d => !isNaN(d[xKey]) && !isNaN(d.burden));
        if (filtered.length > 0) {
            createScatterplot(container, filtered, xKey, xLabel, "Prescription Burden", capitalise(prescription));
        }
    }
}

citySelect.addEventListener("change", updateCharts);
xAxisSelect.addEventListener("change", updateCharts);

updateCharts();
