# Mapping Health Through Nature: Linking Quantified Park Qualities to Spatially Resolved Prescription Data

This file explains how the entire code pipeline can be used to generate all the data for the visualizations.

## Data

* `lexicon.csv` The lexicon of OSM tags and the corresponding health-promoting activity category.
* `ignored_keys.txt` Ignored OSM Keys
* `ignored_values.txt` Ignored OSM Values

All files can be found in the `data` folder.

## Setup

* Install [Python 3.9](https://www.python.org/downloads/release/python-390/).
* Install a current version of [R](https://www.r-project.org)
* Install and start a [couchDB](https://couchdb.apache.org/)
* Install Python dependencies: `pip install -r requirements.txt`
* Install R dependencies: `Rscript dependencies.R`
* Create a folder called `medsat` and place it into the `data` directory
* Download the `2019_spatial_raw_master.geojson` and `2020_spatial_raw_master.geojson` from the [MedSat point_data directory](https://dataserv.ub.tum.de/index.php/s/m1714817_rep?path=%2Fpoint_data) and place the files into the `medsat` directory created in the previous step
* Create a folder called `regions_geojson` and place it into the `osmium_extractor` directory

## Activity-to-Health Mapping

Nothing needs to be done here unless changes want to be made to the health mappings.

* `health_map.csv` Contains all the links between activity category specific health aspects and the MedSat health burdens
* `health_weights.py` Computes the health weights using the `health_map.csv`
* `health_weights.csv` Current computed health weight values

All files can be found in the `health_mapping` folder. 

## Scripts:

This project only works with cities in England.

* `curl.exe -X PUT http://<USERNAME>:<PASSWORD>@127.0.0.1:5984/osm_tags_cache_osmium_<CITY_NAME>` create a database for each city
* `1-osm.py`: Extracts the parks and their elements and spaces from OpenStreetMap and stores them in a couchDB. Example
  invocation: `python 1-osm.py --couchdb http://<USERNAME>:<PASSWORD>@127.0.0.1:5984 --city london --osm_id 65606 --region europe/united-kingdom/england`
* `2-park_fingerprints.py`: Counts the elements and spaces within each park. Example invocation: `python 2-park_fingerprints.py --couchdb http://<USERNAME>:>PASSWORD>@127.0.0.1:5984 --city london`
* `3-park_scores.R`: Compute the park health scores. Example invocation: `Rscript 3-park-scores.R --city_name london`
* `4-lsoas_with_prescriptions.py`: Obtain all LSOA regions with their summed 2019 and 2020 prescription counts per capita. Example invocation: `python 4-lsoas_with_prescriptions.py --city london`
* `5-park_influence_zones.py`: Compute the park influence zones and their average prescription counts per capita. Example invocation: `python 5-park_influence_zones.py --city london`
* `6-lsoa_scores.py`: Compute the LSOA health scores. Example invocation: `python 6-lsoa_scores.py --city london`

## Visualization

The `visualization` folder contains a web-based interface to explore the data. It can be viewed by opening the `index.html` file.

Main page (Map):

* `index.html` Structure
* `index.css` Styling
* `index.js` Functionality

Second page (Results)
* `results.html` Structure
* `results.css` Styling
* `results.js` Functionality
