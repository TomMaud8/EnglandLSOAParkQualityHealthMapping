import os
import argparse
import geopandas as gpd
import warnings

warnings.filterwarnings("ignore")

def extract_prescription_data(city):
    medsat_paths = {
        "2019": "data/medsat/2019_spatial_raw_master.geojson",
        "2020": "data/medsat/2020_spatial_raw_master.geojson"
    }
    city_geojson_path = f"osmium_extractor/cities_geojson/{city.lower().replace(' ', '_')}.geojson"
    output_dir = "osmium_extractor/lsoas_geojson/"
    os.makedirs(output_dir, exist_ok=True)

    key_column = "geography code"  # LSOA identifier
    name_column = "LSOA21NM"       # LSOA name

    print(f"Loading MedSat data for 2019 and 2020...")
    medsat_2019 = gpd.read_file(medsat_paths["2019"])
    medsat_2020 = gpd.read_file(medsat_paths["2020"])

    print(f"Loading city boundary...")
    if not os.path.exists(city_geojson_path):
        raise FileNotFoundError(f"City boundary not found at: {city_geojson_path}")
    city_boundary = gpd.read_file(city_geojson_path)
    city_boundary = city_boundary.to_crs(medsat_2019.crs)

    print("Filtering LSOAs that intersect with city boundary...")
    city_union = city_boundary.geometry.unary_union

    lsoas_2019 = medsat_2019[medsat_2019.geometry.centroid.within(city_union)]
    lsoas_2020 = medsat_2020[medsat_2020.geometry.centroid.within(city_union)]

    print("Merging prescription data from 2019 and 2020...")

    prescription_cols = [col for col in lsoas_2019.columns if col.startswith("o_")]

    # Include name column in 2019
    df_2019 = lsoas_2019[[key_column, name_column, "geometry"] + prescription_cols].copy()
    df_2020 = lsoas_2020[[key_column] + prescription_cols].copy()

    df_2019 = df_2019.set_index(key_column)
    df_2020 = df_2020.set_index(key_column)

    # Sum prescriptions
    df_sum = df_2019[prescription_cols].add(df_2020[prescription_cols], fill_value=0)

    # Attach geometry and name
    df_sum["geometry"] = df_2019["geometry"]
    df_sum["lsoa_name"] = df_2019[name_column]

    # Create GeoDataFrame
    merged_gdf = gpd.GeoDataFrame(df_sum, geometry="geometry", crs=medsat_2019.crs)
    merged_gdf = merged_gdf.to_crs(epsg=4326)

    print(f"Filtered {len(merged_gdf)} LSOAs within {city.title()} (summed over 2019 + 2020).")

    output_path = os.path.join(output_dir, f"{city.lower().replace(' ', '_')}_lsoas_with_prescriptions.geojson")
    merged_gdf.to_file(output_path, driver="GeoJSON")
    print(f"Saved output to: {output_path}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract MedSat LSOA prescriptions for 2019 and 2020 using local city boundary")
    parser.add_argument("--city", required=True, help="City name")
    args = parser.parse_args()
    extract_prescription_data(args.city)
