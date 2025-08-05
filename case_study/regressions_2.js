// Case study regressions_2 js file
// Shows lsoa scores vs prescription rates filtered according to socioeconomic variable quartile scoring

// Main setup
const citySelect = document.getElementById("citySelect");
const prescriptionSelect = document.getElementById("prescriptionSelect");
const cities = ["london", "birmingham", "manchester", "liverpool", "leeds"];
// Get the matching socio factor quartile score labelings
const socioFactors = [
    { key: "incomeScore", label: "Net Income" },
    { key: "unemploymentScore", label: "Unemployment" },
    { key: "deprivationScore", label: "Household Deprivation" }
];

// Get city lsoa data
async function getCityData(city, prescription) {
    // Lsoa scores
    const scorePath = `../results/scores/lsoas/health/lsoa_scores_${city}.csv`;
    // Lsoa geographies
    const geoPath = `../osmium_extractor/lsoas_geojson/${city}_lsoas_with_prescriptions.geojson`;
    // Lsoa socioeconomic variable values and quartile scores
    const socioPath = `../case_study/data/${city}_lsoas_data.csv`;

    const [scoreData, geoData, socioData] = await Promise.all([
        d3.csv(scorePath),
        d3.json(geoPath),
        d3.csv(socioPath)
    ]);

    const prescriptionField = `o_${prescription}_quantity_per_capita`;

    // Map lsoa codes to name and corresponding prescription burdens
    const geoMap = {};
    geoData.features.forEach(f => {
        const lsoa = f.properties["geography code"]?.trim();
        geoMap[lsoa] = {
            name: f.properties["lsoa_name"]?.trim() || "Unknown",
            burden: +f.properties[prescriptionField]
        };
    });

    // Map lsoa codes to socio quartile score values
    const socioMap = {};
    socioData.forEach(d => {
        const lsoa = d["geography code"]?.trim();
        socioMap[lsoa] = {
            incomeScore: +d["c_net annual income score"],
            unemploymentScore: +d["c_percent unemployed score"],
            deprivationScore: +d["c_percent households not deprived in any dimension score"]
        };
    });

    // Combine data
    // For each entry in the scoring data, find the corresponding values in the geo and socio mappings
    return scoreData.map(d => {
        const lsoa = d.lsoa_code?.trim();
        if (!lsoa || !geoMap[lsoa] || !socioMap[lsoa]) return null;
        return {
            lsoa,
            name: geoMap[lsoa].name,
            burden: geoMap[lsoa].burden,
            score: +d[prescription],
            incomeScore: socioMap[lsoa].incomeScore,
            unemploymentScore: socioMap[lsoa].unemploymentScore,
            deprivationScore: socioMap[lsoa].deprivationScore
        };
    }).filter(d => d && !isNaN(d.score) && !isNaN(d.burden));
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
    const xVals = d3.extent(data, d => d[xKey]);
    const ssTot = d3.sum(data, d => Math.pow(d[yKey] - sumY / n, 2));
    const ssRes = d3.sum(data, d => Math.pow(d[yKey] - (slope * d[xKey] + intercept), 2));
    const rSquared = 1 - (ssRes / ssTot);
    const r = Math.sqrt(Math.abs(rSquared)) * Math.sign(slope);

    return {
        x1: xVals[0], y1: slope * xVals[0] + intercept,
        x2: xVals[1], y2: slope * xVals[1] + intercept,
        slope, intercept, r
    };
}

// Create the scatterplot
function createScatterPlot(container, data, title) {
    const margin = { top: 35, right: 20, bottom: 45, left: 55 };
    const width = 300;
    const height = 220;

    const svg = container.append("div")
        .attr("class", "plot-box")
        .append("svg")
        .attr("width", width + margin.left + margin.right)
        .attr("height", height + margin.top + margin.bottom)
        .append("g")
        .attr("transform", `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain(d3.extent(data, d => d.score)).nice().range([0, width]);
    const y = d3.scaleLinear().domain([0, d3.max(data, d => d.burden)]).nice().range([height, 0]);

    // Axes
    svg.append("g").attr("transform", `translate(0,${height})`).call(d3.axisBottom(x));
    svg.append("g").call(d3.axisLeft(y));

    // Lsoa points
    svg.selectAll("circle")
        .data(data)
        .enter().append("circle")
        .attr("cx", d => x(d.score))
        .attr("cy", d => y(d.burden))
        .attr("r", 3)
        .attr("fill", "steelblue")
        .attr("opacity", 0.7);

    // Regression line
    const reg = computeLinearRegression(data, "score", "burden");
    svg.append("line")
        .attr("x1", x(reg.x1)).attr("y1", y(reg.y1))
        .attr("x2", x(reg.x2)).attr("y2", y(reg.y2))
        .attr("stroke", "yellow")
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "4,2");

    // Scatterplot title text - according to socio factor and quartile
    svg.append("text")
        .attr("x", width)
        .attr("y", -10)
        .attr("text-anchor", "end")
        .attr("font-size", "13px")
        .attr("fill", "yellow")
        .text(title);
}

// Update charts depending on selected city and prescription category
// Create twelve scatterplots - four for each socio factor - one for each quartile
// Create two tables summarising the resulting correlation coefficient values
async function updateCharts() {
    const city = citySelect.value;
    const prescription = prescriptionSelect.value;
    const container = d3.select("#scatterContainer");
    container.selectAll("*").remove();
    d3.select("#correlationTable").html("");
    d3.select("#correlationAveragesTable").html("");

    // Key variable initiations
    // Determine which city to process (all is for all cities)
    const processCity = city === "all" ? cities : [city];
    const correlationRecords = [];
    const combinedData = [];

    // Load data for the selected city option
    for (const c of processCity) {
        const data = await getCityData(c, prescription);
        data.forEach(d => d.city = c);
        combinedData.push(...data);

        // Filter data by socio quartile scores
        for (const factor of socioFactors) {
            for (let quartile = 1; quartile <= 4; quartile++) {
                const filtered = data.filter(d => d[factor.key] === quartile);
                if (filtered.length > 3) {
                    const reg = computeLinearRegression(filtered, "score", "burden");
                    correlationRecords.push({
                        city: c,
                        prescription,
                        factor: factor.label,
                        quartile,
                        r: reg.r
                    });
                }
            }
        }
    }

    // If the 'all' option is selected then make the plots show data across all cities combined
    if (city === "all") {
        for (const factor of socioFactors) {
            for (let quartile = 1; quartile <= 4; quartile++) {
                const filtered = combinedData.filter(d => d[factor.key] === quartile);
                if (filtered.length > 3) {
                    createScatterPlot(container, filtered, `${factor.label} Q${quartile}`);
                }
            }
        }
    }
    // Otherwise plots show data for the selected city
    else {
        for (const factor of socioFactors) {
            for (let quartile = 1; quartile <= 4; quartile++) {
                const filtered = combinedData.filter(d => d[factor.key] === quartile);
                if (filtered.length > 3) {
                    createScatterPlot(container, filtered, `${factor.label} Q${quartile}`);
                }
            }
        }
    }

    // Create resulting correlation coefficient summary tables
    createCorrelationTable(correlationRecords);
    createAverageCorrelationTable(correlationRecords);
}

// Create table showing the selected city correlation scores for each socio factor quartile
function createCorrelationTable(data) {
    const table = d3.select("#correlationTable").append("table");
    table.style("margin", "20px").style("border-collapse", "collapse").style("width", "95%");
    const header = table.append("thead").append("tr");

    // Headers
    ["City", "Prescription", "Factor", "Quartile", "r"].forEach(h =>
        header.append("th").text(h)
            .style("padding", "6px 10px")
            .style("border", "1px solid #666")
            .style("text-align", "left")
            .style("vertical-align", "middle")
    );

    // Body
    const tbody = table.append("tbody");
    data.forEach(d => {
        const row = tbody.append("tr");
        [d.city, d.prescription, d.factor, d.quartile, d.r.toFixed(2)].forEach(val =>
            row.append("td").text(val)
                .style("padding", "6px 10px")
                .style("border", "1px solid #666")
                .style("text-align", "left")
                .style("vertical-align", "middle")
        );
    });
}

// Create table showing the selected city average correlation scores for each factor
// Averages are calculated from the socio factor quartile scores
function createAverageCorrelationTable(data) {
    const nested = d3.groups(data, d => d.city, d => d.prescription, d => d.factor);
    const rows = [];

    nested.forEach(([city, byPrescriptions]) => {
        byPrescriptions.forEach(([prescription, byFactors]) => {
            byFactors.forEach(([factor, records]) => {
                const avg = d3.mean(records, r => r.r);
                rows.push({ city, prescription, factor, avg });
            });
        });
    });

    // Headers
    const table = d3.select("#correlationAveragesTable").append("table");
    table.style("margin", "20px").style("border-collapse", "collapse").style("width", "95%");
    const header = table.append("thead").append("tr");
    ["City", "Prescription", "Factor", "Avg r"].forEach(h =>
        header.append("th").text(h)
            .style("padding", "6px 10px")
            .style("border", "1px solid #666")
            .style("text-align", "left")
            .style("vertical-align", "middle")
    );

    // Body
    const tbody = table.append("tbody");
    rows.forEach(d => {
        const row = tbody.append("tr");
        [d.city, d.prescription, d.factor, d.avg.toFixed(2)].forEach(val =>
            row.append("td").text(val)
                .style("padding", "6px 10px")
                .style("border", "1px solid #666")
                .style("text-align", "left")
                .style("vertical-align", "middle")
        );
    });
}

citySelect.addEventListener("change", updateCharts);
prescriptionSelect.addEventListener("change", updateCharts);

updateCharts();
