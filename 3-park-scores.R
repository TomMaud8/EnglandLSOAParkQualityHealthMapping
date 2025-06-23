# Park activity category and health aspect scoring
# Slight adaptations from the original for compatibility with new pipeline
# Load park fingerprint data
    # Area, number of features (elements), how much space those features take up (spaces)
# Split features into categories (activity and health)
# Compute expected values for each feature based on
    # Area (bigger parks should have more)
    # Number of elements (more total might mean more of each type)
# Calculate residual scores
    # If park has more than expected for size - get positive residual
    # If less than expected - negative residual
# Standardize residuals (z-scores)
# Take average area-based and element-based z-scores and turn into a combined score
# Fill in any missing scores with 0
# Output two scoring tables (activity and health)
suppressPackageStartupMessages(library(data.table))
suppressPackageStartupMessages(library(plyr))
suppressPackageStartupMessages(library(dplyr))
suppressPackageStartupMessages(library(modelr))
suppressPackageStartupMessages(library(tidyr))

# Argument parsing
command_args <- commandArgs(trailingOnly = TRUE)
if (length(command_args) < 2 || command_args[1] != "--county_name") {
  stop("Usage: Rscript script.R --county_name COUNTY")
}
county_name <- command_args[2]

# Shared fingerprint processing function
process_fingerprints <- function(file_path, type, output_prefix, categories, area_suffix, node_suffix) {
  fingerprints <- fread(file_path)

  # Convert all measure vars to numeric (to prevent melt warnings)
  measure_vars <- setdiff(names(fingerprints), c("osm_id", "name", "area", "total_elements"))
  fingerprints[, (measure_vars) := lapply(.SD, function(x) as.numeric(as.character(x))), .SDcols = measure_vars]

  # Constants
  THRESHOLD_LM_SPACES <- 0.05
  THRESHOLD_LM_ELEMENTS <- 2

  # Variables for area and element scores
  area_vars <- paste0(categories, area_suffix)
  node_vars <- paste0(categories, node_suffix)

  # Preprocessing the fingerprint data
  fingerprints[is.na(fingerprints)] <- 0
  fingerprints <- fingerprints[name != '']
  fingerprints[, name := as.factor(name)]
  fingerprints[, osm_id := as.factor(osm_id)]

  # Convert each row into a park-specific triplet (park-variable-value) - melt into long format
  fingerprints_melt <- melt(fingerprints, id.vars = c('osm_id', 'name', 'area', 'total_elements'))

  # Area-based residuals
  fingerprints_area_melt <- fingerprints_melt[variable %in% area_vars]
  fingerprints_area_melt[, log_value := log(1 + value, base = 2)]
  fingerprints_area_melt[, log_area := log(1 + area, base = 2)]

  # Area linear regression fitting
  # Predict expected feature value based on park size
  fit_area <- function(varname) {
    dt <- fingerprints_area_melt[variable == varname]
    dt <- copy(dt)
    if (nrow(dt[value > THRESHOLD_LM_SPACES]) < 2) {
      dt[, residuals := 0]
      return(dt)
    }
    model <- lm(log_value ~ log_area, data = dt[value > THRESHOLD_LM_SPACES])
    add_residuals(dt, model, var = "residuals")
  }

  # Apply fitting across all area variables and standardize residuals for better comparability
  # See how much a park deviates from the expected amount
  area_residuals <- lapply(area_vars, fit_area)
  area_residuals <- rbindlist(area_residuals)
  area_residuals[, residuals_zeta := scale(residuals)]
  area_residuals[, variable := gsub(area_suffix, "", variable)]
  area_residuals[, variable := as.factor(variable)]

  # Node-based residuals
  fingerprints_nodes_melt <- fingerprints_melt[variable %in% node_vars]
  fingerprints_nodes_melt[, log_value := log(1 + value, base = 2)]
  fingerprints_nodes_melt[, log_area := log(1 + area, base = 2)]
  fingerprints_nodes_melt[, log_nodes := log(1 + total_elements, base = 2)]

  # Node linear regression fitting
  fit_nodes <- function(varname) {
    dt <- fingerprints_nodes_melt[variable == varname]
    dt <- copy(dt)
    if (nrow(dt[value > THRESHOLD_LM_ELEMENTS]) < 2) {
      dt[, residuals := 0]
      return(dt)
    }
    model <- lm(log_value ~ log_nodes, data = dt[value > THRESHOLD_LM_ELEMENTS])
    add_residuals(dt, model, var = "residuals")
  }

  # Apply fitting across all node variables and standardize residuals for better comparability
  nodes_residuals <- lapply(node_vars, fit_nodes)
  nodes_residuals <- rbindlist(nodes_residuals)
  nodes_residuals[, residuals_zeta := scale(residuals)]
  nodes_residuals[, variable := gsub(node_suffix, "", variable)]
  nodes_residuals[, variable := as.factor(variable)]

  # Combine both models (area-based and node-based residuals)
  all_residuals <- full_join(
    nodes_residuals[, .(osm_id, variable, name, residuals_zeta_nodes = residuals_zeta)],
    area_residuals[, .(osm_id, variable, name, residuals_zeta_areas = residuals_zeta)],
    by = c("osm_id", "variable", "name")
  )

  # Convert to data.table
  all_residuals <- as.data.table(all_residuals)

  # Combined score is the average of both standardized residuals
  set(all_residuals, which(is.na(all_residuals$residuals_zeta_nodes)), "residuals_zeta_nodes", 0)
  set(all_residuals, which(is.na(all_residuals$residuals_zeta_areas)), "residuals_zeta_areas", 0)
  all_residuals[, combined_score := rowMeans(.SD, na.rm = TRUE),
                .SDcols = c("residuals_zeta_nodes", "residuals_zeta_areas")]

  # Fill missing categories
  all_ids <- unique(fingerprints[, .(osm_id, name)])
  full_grid <- CJ(osm_id = all_ids$osm_id, variable = categories)
  full_grid <- merge(full_grid, all_ids, by = "osm_id", all.x = TRUE)

  all_residuals <- merge(full_grid, all_residuals, by = c("osm_id", "variable", "name"), all.x = TRUE)
  all_residuals[is.na(combined_score), combined_score := 0]

  # Reshape from long to wide format: each variable (category/aspect) as column
  wide_scores <- dcast(all_residuals, osm_id + name ~ variable, value.var = "combined_score")

  # Output
  output_dir <- file.path("results", "scores", type)
  dir.create(output_dir, showWarnings = FALSE, recursive = TRUE)
  output_file <- file.path(output_dir, paste0(output_prefix, county_name, ".csv"))
  fwrite(wide_scores, output_file)
  cat(paste0("Saved ", output_prefix, " scores of ", county_name, " to ", output_file, "\n"))
}

# Run for both activity categories and health aspects
activity_categories <- c("physical", "environmental", "nature", "social", "cultural")
health_aspects <- c("Cognitive Health", "General Health", "Mental Health",
                    "Physical Health", "Social Health", "Well-being")

process_fingerprints(
  file_path = paste0("results/fingerprints/activities/park_fingerprints_", county_name, ".csv"),
  type = "activities",
  output_prefix = "park_scores_",
  categories = activity_categories,
  area_suffix = "_spaces",
  node_suffix = "_elements"
)

process_fingerprints(
  file_path = paste0("results/fingerprints/health/park_fingerprints_health_", county_name, ".csv"),
  type = "health",
  output_prefix = "park_scores_health_",
  categories = health_aspects,
  area_suffix = "_spaces",
  node_suffix = "_elements"
)
