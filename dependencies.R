# Use a CRAN mirror
options(repos = c(CRAN = "https://cloud.r-project.org"))

# Create user-local library directory if missing
user_lib <- Sys.getenv("R_LIBS_USER")
if (!dir.exists(user_lib)) dir.create(user_lib, recursive = TRUE)

# Install required packages
install.packages(c("data.table", "dplyr", "modelr", "plyr"), lib = user_lib)
