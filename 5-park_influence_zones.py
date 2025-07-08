# Python script to compute the park influence zones and get the area-weighted prescription totals within each zone

import os
import argparse
import osmnx as ox
import geopandas as gpd
import networkx as nx
import numpy as np
from tqdm import tqdm
import warnings

warnings.filterwarnings("ignore")

# Main function
def compute_influence_zones(city, output_dir="./results/zones", park_base_dir="./osmium_extractor/parks_geojson", cache_dir="./cache/networks"):

    print(f"Processing city: {city}")

    # Output directory
    output_path = os.path.join(output_dir, f"influence_zones_{city}.geojson")
    os.makedirs(cache_dir, exist_ok=True)

    # Get lsoa prescription data from the lsoa geojson files created in the previous script
    lsoa_path = f"osmium_extractor/lsoas_geojson/{city.lower()}_lsoas_with_prescriptions.geojson"
    if not os.path.exists(lsoa_path):
        raise FileNotFoundError(f"LSOA prescription file not found at: {lsoa_path}")
    lsoa_gdf = gpd.read_file(lsoa_path)
    # Extract prescription columns
    prescription_cols = [col for col in lsoa_gdf.columns if col.startswith("o_")]
    # Reproject lsoas to projected CRS for more accurate area calculations
    lsoa_gdf = lsoa_gdf.to_crs(epsg=27700)

    # Get city boundary polygon
    boundary_path = f"./osmium_extractor/cities_geojson/{city}.geojson"
    if not os.path.exists(boundary_path):
        raise FileNotFoundError(f"City boundary file not found at: {boundary_path}")
    city_boundary = gpd.read_file(boundary_path)
    city_polygon = city_boundary.unary_union

    # Get the walkable city street network and cache it
    cache_path = os.path.join(cache_dir, f"{city}_network.graphml")
    if os.path.exists(cache_path):
        print("Loading cached street network...")
        G = ox.load_graphml(cache_path)
    else:
        print("Downloading and caching city street network...")
        G = ox.graph_from_polygon(city_polygon, network_type='walk')
        ox.save_graphml(G, cache_path)

    # Project the graph to a planar CRS to get more accurate distances and travel times
    G_proj = ox.project_graph(G)

    # Compute the travel time for each edge
    # Using the average human walking speed of 4.5 km/h
    walking_speed_mps = 4.5 * 1000 / 3600
    for u, v, k, data in G_proj.edges(keys=True, data=True):
        length = data.get('length', 1)
        data['travel_time'] = length / walking_speed_mps

    # Download land use polygons
    print("Downloading land use polygons...")
    tags = {'landuse': True}
    landuse_gdf = ox.features_from_polygon(city_polygon, tags=tags)
    # Filter for residential and mixed-use areas - to get most likely areas where people live
    allowed_landuses = ['residential', 'mixed']
    landuse_gdf = landuse_gdf[landuse_gdf['landuse'].isin(allowed_landuses)]
    landuse_gdf = landuse_gdf.to_crs(G_proj.graph["crs"])

    # Load parks and city boundary
    park_dir = os.path.join(park_base_dir, city)
    park_files = [f for f in os.listdir(park_dir) if f.endswith(".geojson") and f.replace(".geojson", "").isdigit()]
    influence_zones = []
    city_union = city_polygon

    # Check that the park geometries are not empty and actually fall within the city by their centroid
    filtered_park_files = []
    for park in park_files:
        park_path = os.path.join(park_dir, park)
        try:
            park_gdf = gpd.read_file(park_path)
            park_geom = park_gdf.geometry.unary_union
            if park_geom.is_empty or not park_geom.is_valid:
                continue
            if city_union.contains(park_geom.centroid):
                filtered_park_files.append(park)
        except Exception as e:
            print(f"Error checking park {park}: {e}")
            continue

    # Generate influnece zones per park
    print("Generating park influence zones...")

    # For each filtered park
    for park in tqdm(filtered_park_files):
        # Load park geometry
        osm_id = park.replace(".geojson", "")
        park_path = os.path.join(park_dir, park)
        try:
            park_gdf = gpd.read_file(park_path)
            park_geom = park_gdf.geometry.unary_union
            if park_geom.is_empty or not park_geom.is_valid:
                continue
            # Project the park geometry to match the road network
            park_geom_proj = gpd.GeoSeries([park_geom], crs="EPSG:4326").to_crs(G_proj.graph["crs"]).iloc[0]
            boundary = park_geom_proj.boundary
            # For LineString extract the boundary coordinates directly
            if boundary.geom_type == 'LineString':
                boundary_coords = list(boundary.coords)
            # For MultiLineString extract all parts of the boundary and merge them
            elif boundary.geom_type == 'MultiLineString':
                boundary_coords = []
                for line in boundary.geoms:
                    boundary_coords.extend(line.coords)
            # Otherwise don't get any coordinates in which case the parks with no usable boundary
            else:
                boundary_coords = []

            if not boundary_coords:
                continue

            # Get the park boundary points and find the nearest graph nodes to them
            boundary_nodes = ox.distance.nearest_nodes(G_proj, X=[pt[0] for pt in boundary_coords], Y=[pt[1] for pt in boundary_coords])
            # Find all nodes that are reachable within a 15-minute walk from the park boundary nodes
            # Define a 15-minute travel time (900 seconds)
            travel_time_limit = 900
            reachable_nodes = set()
            for node in boundary_nodes:
                # Using Dijkstra's algorithm to find the shortest paths
                lengths = nx.single_source_dijkstra_path_length(G_proj, node, cutoff=travel_time_limit, weight='travel_time')
                reachable_nodes.update(lengths.keys())

            # If no nodes are reachable then skip
            if not reachable_nodes:
                print(f"No reachable area for park {osm_id}, skipping.")
                continue
            else:
                # Otherwise filter the generated subgraph using space syntax metrics
                subgraph = G_proj.subgraph(reachable_nodes)
                # Closeness centrality (integration)
                closeness = nx.closeness_centrality(subgraph, distance='travel_time')
                # Betweenness centrality (choice/control)
                betweenness = nx.betweenness_centrality(subgraph, weight='travel_time', normalized=True)
                # Degree (connectivity)
                degree_dict = dict(subgraph.degree())

                # Metric threshold definition
                # Calculate teh 50th percentile threshold for each metrics (median)
                closeness_thresh = np.percentile(list(closeness.values()), 50)
                betweenness_thresh = np.percentile(list(betweenness.values()), 50)
                degree_thresh = np.percentile(list(degree_dict.values()), 50)

                # Get all nodes that fall within the specified land use polygons (residential or mixed)
                node_xy = [(G_proj.nodes[n]['x'], G_proj.nodes[n]['y']) for n in subgraph.nodes]
                node_gdf = gpd.GeoDataFrame(index=subgraph.nodes, geometry=gpd.points_from_xy(*zip(*node_xy)), crs=G_proj.graph["crs"])
                in_landuse_nodes = set()
                for land_geom in landuse_gdf.geometry:
                    if land_geom.is_empty or not land_geom.is_valid:
                        continue
                    matches = node_gdf[node_gdf.geometry.intersects(land_geom)]
                    in_landuse_nodes.update(matches.index)

                # Only keep the nodes in the subgraph if they meet 2/3 thresholds or are in one of the specified land use polygons
                filtered_nodes = []
                for n in subgraph.nodes:
                    score = sum([
                        closeness[n] >= closeness_thresh,
                        betweenness[n] >= betweenness_thresh,
                        degree_dict[n] >= degree_thresh
                    ])
                    if score >= 2 or n in in_landuse_nodes:
                        filtered_nodes.append(n)

                if not filtered_nodes:
                    print(f"No suitable nodes for park {osm_id}, skipping.")
                    continue

                # Create a convex hull over the selected nodes and marge them with the park shape
                nodes_gdf = ox.graph_to_gdfs(G_proj.subgraph(filtered_nodes), nodes=True, edges=False)
                zone_geom = nodes_gdf.unary_union.convex_hull.union(park_geom_proj)

            # Reproject the zone to the british national grid for area calculation
            zone_geom_proj = gpd.GeoSeries([zone_geom], crs=G_proj.graph["crs"]).to_crs(epsg=27700).iloc[0]

            # ZONE PRESCRIPTION CALCULATION

            # Get the intersecting lsoas with the influence zone
            intersecting = lsoa_gdf[lsoa_gdf.geometry.intersects(zone_geom_proj)].copy()
            if intersecting.empty:
                print(f"No intersecting LSOAs for park {osm_id}")
                continue

            # Compute the weight of the intersection - how much intersecting area there is
            intersecting["intersection"] = intersecting.geometry.intersection(zone_geom_proj)
            intersecting["intersection_area"] = intersecting["intersection"].area
            intersecting["lsoa_area"] = intersecting.geometry.area
            intersecting["weight"] = intersecting["intersection_area"] / intersecting["lsoa_area"]

            # Compute the weighted averages of the prescription outcomes
            prescription_totals = {}
            for col in prescription_cols:
                weighted_sum = (intersecting[col] * intersecting["weight"]).sum()
                weight_sum = intersecting["weight"].sum()
                prescription_totals[col] = weighted_sum / weight_sum if weight_sum > 0 else 0

            zone_data = {
                "osm_id": osm_id,
                **prescription_totals
            }
            # Output the park zone along with the average prescription counts
            zone_geom_final = gpd.GeoSeries([zone_geom_proj], crs=27700).to_crs(epsg=4326).iloc[0]
            zone = gpd.GeoDataFrame([zone_data], geometry=[zone_geom_final], crs="EPSG:4326")
            influence_zones.append(zone.iloc[0])

        except Exception as e:
            print(f"Error generating zone for park {osm_id}: {e}")
            continue

    # Output all the park influence zones and prescription counts into one geodataframe
    if influence_zones:
        result_gdf = gpd.GeoDataFrame(influence_zones)
        os.makedirs(output_dir, exist_ok=True)
        result_gdf.to_file(output_path, driver="GeoJSON")
        print(f"Saved influence zones to: {output_path}")
    else:
        print("No zones generated.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate park influence zones with area-weighted prescription totals")
    parser.add_argument("--city", required=True, type=str)
    args = parser.parse_args()
    compute_influence_zones(city=args.city)
