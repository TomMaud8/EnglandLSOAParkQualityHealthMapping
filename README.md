# Mapping Health Through Nature: Linking Park Quality Health Scores to Spatially Resolved Prescription Data

I verify that I am the sole author of the programs contained in this archive, except where explicitly stated to the contrary. - Tom Maudling, 07/08/2025

This file explains what the code does, how it can be used and executed.

# Foundational Work

This project is based on the work by Dietz et al. The following files were taken from their work.

GitHub link to project by Dietz et al.: https://github.com/LinusDietz/Health-Promoting-Parks-Replication

In the `data` folder:

* `ignored_keys.txt`
* `ignored_values.txt`
* `lexicon.csv`

In the `osmium_extractor` folder:

* `city.py` City helper class.
* `couchdb.py` CouchDB utility class.
* `osmium_handlers.py` OSM extraction helper class.
* `export-config.json` Export configurations.

Scripts (the original code was taken and modified):

* `1-osm.oy`
* `2-park_fingerprints.py`
* `3-park-scores.R`
* `dependencies.R`

Additional text files:

* `requirements.txt`

## Data

* `lexicon.csv` The lexicon of OSM tags and the corresponding health-promoting activity categories.
* `ignored_keys.txt` Ignored OSM Keys.
* `ignored_values.txt` Ignored OSM Values.

All files can be found in the `data` folder.

## Setup

* Install [Python 3.9](https://www.python.org/downloads/release/python-390/).
* Install a current version of [R](https://www.r-project.org).
* Install and start a [couchDB](https://couchdb.apache.org/).
* Install Python dependencies: `pip install -r requirements.txt`.
* Install R dependencies: `Rscript dependencies.R`.
* Create a folder called `medsat` and place it into the `data` directory.
* Download the `2019_spatial_raw_master.geojson` and `2020_spatial_raw_master.geojson` from the [MedSat point_data directory](https://dataserv.ub.tum.de/index.php/s/m1714817_rep?path=%2Fpoint_data) and place the files into the `medsat` directory created in the previous step.
* Create a folder called `regions_geojson` and place it into the `osmium_extractor` directory.
* Create a folder called `cache` in the root directory and inside it create a folder called `networks`. This is used to cache the city pedestrian street networks.

## Activity-to-Health Mapping

Nothing needs to be done here unless changes want to be made to the health mappings.

* `health_map.csv` Contains all the links between activity category specific health aspects and the MedSat health burdens.
* `health_weights.py` Computes the health weights using the `health_map.csv`.
* `health_weights.csv` Current computed health weight values.

All files can be found in the `health_mapping` folder. 

## Scripts

This project only works with cities in England.

* `curl.exe -X PUT http://<USERNAME>:<PASSWORD>@127.0.0.1:5984/osm_tags_cache_osmium_<CITY_NAME>` create a database for each city.
* `1-osm.py`: Extracts the parks and their elements and spaces from OpenStreetMap and stores them in a couchDB. Example
  invocation: `python 1-osm.py --couchdb http://<USERNAME>:<PASSWORD>@127.0.0.1:5984 --city london --osm_id 65606 --region europe/united-kingdom/england`.
* `2-park_fingerprints.py`: Counts the elements and spaces within each park. Example invocation: `python 2-park_fingerprints.py --couchdb http://<USERNAME>:>PASSWORD>@127.0.0.1:5984 --city london`.
* `3-park_scores.R`: Compute the park health scores. Example invocation: `Rscript 3-park-scores.R --city_name london`.
* `4-lsoas_with_prescriptions.py`: Obtain all LSOA regions with their summed 2019 and 2020 prescription counts per capita. Example invocation: `python 4-lsoas_with_prescriptions.py --city london`.
* `5-park_influence_zones.py`: Compute the park influence zones and their average prescription counts per capita. Example invocation: `python 5-park_influence_zones.py --city london`.
* `6-lsoa_scores.py`: Compute the LSOA health scores. Example invocation: `python 6-lsoa_scores.py --city london`.

## OSM Extractions

The `osmium_extractor` folder contains all `geojson` and `pbf` files generated from the scripts.

* `cities_geojson` contains all extracted cities.
* `lsoas_geojson` contains all extracted LSOAs with prescription data by city.
* `parks_geojson` contains all extracted parks by city.
* `regions_geojson` contains the extracted England region.

## Results

The `results` folder contains all the results generated from the scripts.

* `fingerprints` contains all park fingerprints collected by city.
* `scores` contains all generated park/LSOA activity and health scores by city.
* `zones` contains all park influence zones with prescription values by city.

## Dashboard Visualisations

The `dashboard` folder contains the web-based interface to explore the data. It can be viewed by opening the `index.html` file.

Main page (Map):

* `index.html` Structure.
* `index.css` Styling.
* `index.js` Functionality.

Second page (Results):

* `results.html` Structure.
* `results.css` Styling.
* `results.js` Functionality.

## Case Study

The `case_study` folder contains all the additional files that were only used to support the case study in the report.

* `lsoa_data.py` extract all LSOA's with key socioeconomic factors within the selected city. The city-specific csv files are stored in the contained `data` folder.
* `regressions_1.html` First case study visualisations. More data about these visualisations can be seen on the page.
* `regressions_1.js` Functionality for `regressions_1.html`
* `regressions_2.html` Second case study visualisations. More data about these visualisations can be seen on the page.
* `regressions_2.js` Functionality for `regressions_2.html`
