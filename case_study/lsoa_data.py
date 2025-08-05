# This script obtains all the key socioeconomic variables for each lsoa
# It also assigns quartile scores to each lsoa's socioeconomic value based on their relative value positions

# Q1 = worst
# Q4 = best

# Percent unemployed - Q1 = most unemployed,  Q4 = least unemployed
# Household deprivation - Q1 = least healthy households, Q4 = most healthy households
# Net annual income - Q1 = lowest income, Q4 = highest income

import os
import argparse
import geopandas as gpd
import pandas as pd
import warnings

warnings.filterwarnings("ignore")

# Assigning quartile scores
def compute_quartile_scores(series, ascending=True):
    # value rankings
    # ascending = true - lower values get lower ranks
    # ascending = false - higher values get lower ranks
    ranked = series.rank(method='min', ascending=ascending)
    try:
        quartiles = pd.qcut(ranked, 4, labels=[1, 2, 3, 4])
    except ValueError:
        # Return none if not enough unique values
        return pd.Series([None] * len(series), index=series.index)
    return quartiles.astype(pd.Int64Dtype())


# Main function to get all the lsoas in the specified city with the key socioeconomic variables
def get_lsoa_data(city):
    # Get medsat data
    medsat_paths = {
        "2019": "../data/medsat/2019_spatial_raw_master.geojson",
        "2020": "../data/medsat/2020_spatial_raw_master.geojson"
    }

    city_geojson_path = f"../osmium_extractor/cities_geojson/{city.lower().replace(' ', '_')}.geojson"
    output_dir = os.path.join(os.path.dirname(__file__), "data")
    os.makedirs(output_dir, exist_ok=True)

    # Key lsoa identifying columns
    key_column = "geography code"
    name_column = "LSOA21NM"

    # Load MedSat data
    print(f"Loading MedSat data for 2019 and 2020...")
    medsat_2019 = gpd.read_file(medsat_paths["2019"])
    medsat_2020 = gpd.read_file(medsat_paths["2020"])

    medsat_2019.columns = medsat_2019.columns.str.strip()
    medsat_2020.columns = medsat_2020.columns.str.strip()

    # Load city boundary
    print(f"Loading city boundary...")
    if not os.path.exists(city_geojson_path):
        raise FileNotFoundError(f"City boundary not found at: {city_geojson_path}")
    city_boundary = gpd.read_file(city_geojson_path)
    city_boundary = city_boundary.to_crs(medsat_2019.crs)

    # Get lsoas within city boundary
    print("Filtering LSOAs within city boundary...")
    city_union = city_boundary.geometry.unary_union
    lsoas_2019 = medsat_2019[medsat_2019.geometry.centroid.within(city_union)].copy()
    lsoas_2020 = medsat_2020[medsat_2020.geometry.centroid.within(city_union)].copy()

    # Identify key socioeconomic variables that will be used
    socio_cols = [
        "c_percent unemployed",
        "c_percent households not deprived in any dimension",
        "c_net annual income"
    ]

    # Data preparation
    df_2019 = lsoas_2019[[key_column, name_column] + socio_cols].copy().set_index(key_column)
    df_2020 = lsoas_2020[[key_column] + socio_cols].copy().set_index(key_column)

    # Sum each of the values from 2019 and 2020
    df_sum = df_2019[socio_cols].add(df_2020[socio_cols], fill_value=0)
    df_sum["lsoa_name"] = df_2019[name_column]

    # Assign the appropriate quartile scores to each socioeconomic variable
    df_sum["c_percent unemployed score"] = compute_quartile_scores(df_sum["c_percent unemployed"], ascending=True)
    df_sum["c_percent households not deprived in any dimension score"] = compute_quartile_scores(
        df_sum["c_percent households not deprived in any dimension"], ascending=False)
    df_sum["c_net annual income score"] = compute_quartile_scores(
        df_sum["c_net annual income"], ascending=False)

    # Reset index
    df_sum = df_sum.reset_index()

    # Final output columns in the csv file
    output_cols = [
        key_column,
        "lsoa_name",
        "c_percent unemployed",
        "c_percent households not deprived in any dimension",
        "c_net annual income",
        "c_percent unemployed score",
        "c_percent households not deprived in any dimension score",
        "c_net annual income score"
    ]
    df_sum = df_sum[output_cols]

    print(f"Filtered {len(df_sum)} LSOAs within {city.title()}")
    output_path = os.path.join(output_dir, f"{city.lower().replace(' ', '_')}_lsoas_data.csv")
    df_sum.to_csv(output_path, index=False)
    print(f"Saved output to: {output_path}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract LSOAs with socioeconomic attributes")
    parser.add_argument("--city", required=True, help="City name")
    args = parser.parse_args()
    get_lsoa_data(args.city)
