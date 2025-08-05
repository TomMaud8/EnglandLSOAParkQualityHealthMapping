# Park scoring
# Original code is from project by Dietz et al.

suppressPackageStartupMessages(library(data.table))
suppressPackageStartupMessages(library(plyr))
suppressPackageStartupMessages(library(dplyr))
suppressPackageStartupMessages(library(modelr))

# Argument parsing - get city
command_args <- commandArgs(trailingOnly = TRUE)
if (length(command_args) < 2 || command_args[1] != "--city_name") {
  stop("Usage: Rscript script.R --city_name CITY")
}
city_name <- command_args[2]

# Load and clean fingerprint data using updated directory structure
fingerprints <- fread(paste0("results/fingerprints/park_fingerprints_", city_name, ".csv"))
fingerprints[is.na(fingerprints)] <- 0
fingerprints <- fingerprints[name != '']
fingerprints[, name := as.factor(name)]
fingerprints[, osm_id := as.factor(osm_id)]

# Coerce all the relevant columns to numeric
# More generalized by automatically inferring the columns rather than hardcoding
measure_vars <- setdiff(names(fingerprints), c("osm_id", "name", "area", "total_elements"))
fingerprints[, (measure_vars) := lapply(.SD, as.numeric), .SDcols = measure_vars]

# Melt data
fingerprints_melt <- melt(fingerprints, id.vars = c('osm_id', 'name', 'area', 'total_elements'))

# Define variables
# Use _spaces instead of _area and and _elements instead of _nodes (naming change from original)
area_vars <- c('physical_spaces', 'environmental_spaces', 'nature_spaces', 'social_spaces', 'cultural_spaces')
node_vars <- c('physical_elements', 'environmental_elements', 'nature_elements', 'social_elements', 'cultural_elements')

# Thresholds
THRESHOLD_LM_SPACES <- 0.05
THRESHOLD_LM_ELEMENTS <- 2

# Area regression residuals
# Generalized into a reusable function
get_area_residuals <- function(varname) {
  dt <- fingerprints_melt[variable == varname]
  dt[, log_value := log(1 + value, base = 2)]
  dt[, log_area := log(1 + area, base = 2)]
  dt_valid <- dt[value > THRESHOLD_LM_SPACES]
  # If there is insufficient data then set residuals to 0 to avoid regression errors
  if (nrow(dt_valid) < 2) {
    dt[, residuals := 0]
  } else {
    model <- lm(log_value ~ log_area, data = dt_valid)
    dt <- add_residuals(dt, model, var = "residuals")
  }
  dt
}

# Run for all space features
area_residuals <- lapply(area_vars, get_area_residuals)
area_residuals <- rbindlist(area_residuals)
area_residuals[, residuals_zeta := scale(residuals)]
area_residuals[, variable := gsub("_spaces", "", variable)]
area_residuals[, variable := as.factor(variable)]

# Node regression residuals
get_node_residuals <- function(varname) {
  dt <- fingerprints_melt[variable == varname]
  dt[, log_value := log(1 + value, base = 2)]
  dt[, log_nodes := log(1 + total_elements, base = 2)]
  dt_valid <- dt[value > THRESHOLD_LM_ELEMENTS]
  if (nrow(dt_valid) < 2) {
    dt[, residuals := 0]
  } else {
    model <- lm(log_value ~ log_nodes, data = dt_valid)
    dt <- add_residuals(dt, model, var = "residuals")
  }
  dt
}

# Run for all element features
node_residuals <- lapply(node_vars, get_node_residuals)
node_residuals <- rbindlist(node_residuals)
node_residuals[, residuals_zeta := scale(residuals)]
node_residuals[, variable := gsub("_elements", "", variable)]
node_residuals[, variable := as.factor(variable)]

# Combine residuals and get the average
# Do a full join by osm id and variable rather than matching suffixes manually
all_residuals <- full_join(
  node_residuals[, .(osm_id, variable, name, residuals_zeta_nodes = residuals_zeta)],
  area_residuals[, .(osm_id, variable, name, residuals_zeta_areas = residuals_zeta)],
  by = c("osm_id", "variable", "name")
)

# Replace missing values with 0
all_residuals[is.na(residuals_zeta_nodes), residuals_zeta_nodes := 0]
all_residuals[is.na(residuals_zeta_areas), residuals_zeta_areas := 0]

# Compute combined score
all_residuals[, combined_score := rowMeans(.SD, na.rm = TRUE),
              .SDcols = c("residuals_zeta_nodes", "residuals_zeta_areas")]

# Use wide format: one row per park
wide_scores <- dcast(all_residuals, osm_id + name ~ variable, value.var = "combined_score")

# Save output
output_file <- paste0("results/scores/parks/activities/park_scores_", city_name, ".csv")
dir.create(dirname(output_file), showWarnings = FALSE, recursive = TRUE)
fwrite(wide_scores, output_file)

# ------------------------
# Health Score Calculation
# ------------------------

# Health outcome weights - determined using health_weights.py in the health_mapping directory
health_weights <- data.frame(
  variable = c("cultural", "environmental", "nature", "physical", "social"),
  Anxiety = c(0.0, 0.23529411764705882, 0.19047619047619047, 0.06666666666666667, 0.0),
  Asthma = c(0.0, 0.058823529411764705, 0.09523809523809523, 0.0, 0.0),
  Depression = c(0.0, 0.29411764705882354, 0.42857142857142855, 0.4, 0.6428571428571429),
  Diabetes = c(1.0, 0.29411764705882354, 0.047619047619047616, 0.26666666666666666, 0.2857142857142857),
  Hypertension = c(0.0, 0.11764705882352941, 0.23809523809523808, 0.26666666666666666, 0.07142857142857142)
)

# Melt wide_scores to long format for joining
wide_long <- melt(wide_scores, id.vars = c("osm_id", "name"), variable.name = "variable")

# Join activity scores with health weights
joined <- merge(wide_long, health_weights, by = "variable")

# Multiply each activity score by the corresponding health weight
for (health in c("Anxiety", "Asthma", "Depression", "Diabetes", "Hypertension")) {
  joined[[health]] <- joined$value * joined[[health]]
}

# Sum across all activity categories for each health outcome to get per-park health scores
health_scores <- joined[, lapply(.SD, sum), by = .(osm_id, name), .SDcols = c("Anxiety", "Asthma", "Depression", "Diabetes", "Hypertension")]

# Set health score column names to lowercase
setnames(health_scores, old = names(health_scores)[3:ncol(health_scores)],
         new = tolower(names(health_scores)[3:ncol(health_scores)]))

# Save to separate health score file
health_output_file <- paste0("results/scores/parks/health/park_scores_", city_name, ".csv")
dir.create(dirname(health_output_file), showWarnings = FALSE, recursive = TRUE)
fwrite(health_scores, health_output_file)

cat(paste0("Written park activity scores of ", city_name, " to ", output_file, "\n"))
cat(paste0("Written park health scores of ", city_name, " to ", health_output_file, "\n"))
