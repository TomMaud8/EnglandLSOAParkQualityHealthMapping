import os
import argparse
import geopandas as gpd
import warnings

warnings.filterwarnings("ignore")

def extract_prescription_data(city):
    medsat_path = "data/medsat/2020_spatial_raw_master.geojson"
    city_geojson_path = f"osmium_extractor/cities_geojson/{city.lower().replace(' ', '_')}.geojson"
    output_dir = "osmium_extractor/lsoas_geojson/"
    os.makedirs(output_dir, exist_ok=True)

    print(f"Loading MedSat data...")
    medsat = gpd.read_file(medsat_path)

    print(f"Loading city boundary...")
    if not os.path.exists(city_geojson_path):
        raise FileNotFoundError(f"City boundary not found at: {city_geojson_path}")
    city_boundary = gpd.read_file(city_geojson_path)
    city_boundary = city_boundary.to_crs(medsat.crs)

    print("Filtering LSOAs that intersect with city boundary...")
    city_union = city_boundary.geometry.unary_union
    in_city = medsat[medsat.geometry.centroid.within(city_union)]

    # Convert to WGS84 for Leaflet
    in_city = in_city.to_crs(epsg=4326)

    print(f"Filtered {len(in_city)} LSOAs within {city.title()}.")

    output_path = os.path.join(output_dir, f"{city.lower().replace(' ', '_')}_lsoas_with_prescriptions.geojson")
    in_city.to_file(output_path, driver="GeoJSON")
    print(f"Saved output to: {output_path}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract MedSat LSOA prescriptions using local city boundary")
    parser.add_argument("--city", required=True, help="City name")
    args = parser.parse_args()
    extract_prescription_data(args.city)
