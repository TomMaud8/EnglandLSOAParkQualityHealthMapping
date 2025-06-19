# Park influence zones
# Creating polygons that include the walkable rach plus additional influence determined by space syntax metrics
import os
import math
import argparse
import osmnx as ox
import geopandas as gpd
import networkx as nx
from tqdm import tqdm
import warnings

warnings.filterwarnings("ignore")

# Helper function to normalize values
def normalize(value, min_val, max_val):
    return (value - min_val) / (max_val - min_val) if max_val > min_val else 0.5

# Get park boundary nodes and generate ego graphs (subgraphs) for each of them
# Using nearest road network nodes
# Will be used to get the walking radius (800m) from any point along the boundary of the park
# Simulating accessible street network coverage around the park
def get_boundary_nodes(G_proj, park_geom_proj, weight_attr, radius):
    park_boundary = park_geom_proj.boundary
    boundary_nodes = ox.distance.nearest_nodes(G_proj, X=park_boundary.xy[0], Y=park_boundary.xy[1], return_dist=False)
    subgraphs = [nx.ego_graph(G_proj, node, radius=radius, distance=weight_attr) for node in boundary_nodes]
    combined_graph = nx.compose_all(subgraphs)
    return combined_graph

# Main function
def compute_influence_zones(county, output_dir="./results/zones", park_dir="./osmium_extractor/parks_geojson"):
    print(f"Processing county: {county}")
    output_path = os.path.join(output_dir, f"influence_zones_{county}.geojson")

    # Load and project the county street network
    print("Getting county street network...")
    G = ox.graph_from_place(f"{county}, England", network_type='all')
    G_proj = ox.project_graph(G)

    # Use speed data if possible to get travel times but otherwise use normal length distance
    if 'speed_kph' in next(iter(G_proj.edges(data=True)))[2]:
        G_proj = ox.add_edge_speeds(G_proj)
        G_proj = ox.add_edge_travel_times(G_proj)
        weight_attr = 'travel_time'
    else:
        weight_attr = 'length'

    # Get park files
    park_files = [f for f in os.listdir(park_dir) if f.endswith(".geojson") and f.replace(".geojson", "").isdigit()]

    # Initializing influence zone space syntax metrics
    influence_zones = []
    integration_vals = []
    choice_vals = []
    degree_vals = []
    reach_vals = []
    park_areas = []

    print("Analyzing parks...")
    county_boundary = gpd.read_file(f"./osmium_extractor/counties_geojson/{county}.geojson")
    county_union = county_boundary.geometry.unary_union
    filtered_park_files = []
    # Check if the parks are within the selected county
    for fname in park_files:
        park_path = os.path.join(park_dir, fname)
        try:
            park_gdf = gpd.read_file(park_path)
            park_geom = park_gdf.geometry.unary_union
            if park_geom.is_empty or not park_geom.is_valid:
                continue
            if county_union.contains(park_geom.centroid):
                filtered_park_files.append(fname)
        except Exception as e:
            print(f"Error checking park {fname}: {e}")
            continue

    # Computing space syntax metrics for each park
    park_stats = {}
    for fname in tqdm(filtered_park_files):
        osm_id = fname.replace(".geojson", "")
        park_path = os.path.join(park_dir, fname)
        try:
            park_gdf = gpd.read_file(park_path)
            park_geom = park_gdf.geometry.unary_union
            if park_geom.is_empty or not park_geom.is_valid:
                continue

            # Computing within a localized (max 2km) radius of the park for more computational efficiency
            centroid_latlon = park_geom.centroid
            centroid_proj = gpd.GeoSeries([centroid_latlon], crs="EPSG:4326").to_crs(G_proj.graph["crs"]).iloc[0]
            park_geom_proj = gpd.GeoSeries([park_geom], crs="EPSG:4326").to_crs(G_proj.graph["crs"]).iloc[0]

            area_m2 = park_geom_proj.area
            node_id = ox.distance.nearest_nodes(G_proj, centroid_proj.x, centroid_proj.y)

            approx_radius = max(2000, math.sqrt(area_m2) * 1.2)
            local_subgraph = nx.ego_graph(G_proj, node_id, radius=approx_radius, distance=weight_attr)

            # Space syntax metrics
            # Closeness - integration - how close it is to other nodes
            closeness = nx.closeness_centrality(local_subgraph, distance=weight_attr)
            # Betweenness - choice - how often it is on a shortest path
            betweenness = nx.betweenness_centrality(local_subgraph, weight=weight_attr, normalized=True)
            # Degree - number of direct connections
            degree_dict = dict(local_subgraph.degree())
            # Reach - how many reachable nodes are within 1000m of the node
            reachable_nodes = nx.ego_graph(G_proj, node_id, radius=1000, distance='length').number_of_nodes()
            reach = reachable_nodes / len(G_proj.nodes)

            integration = closeness.get(node_id, 0)
            choice = betweenness.get(node_id, 0)
            degree = degree_dict.get(node_id, 1)

            park_stats[osm_id] = {
                "centroid": centroid_latlon,
                "geometry": park_geom_proj,
                "area": area_m2,
                "node_id": node_id,
                "integration": integration,
                "choice": choice,
                "degree": degree,
                "reach": reach
            }

            integration_vals.append(integration)
            choice_vals.append(choice)
            degree_vals.append(degree)
            reach_vals.append(reach)
            park_areas.append(area_m2)

        except Exception as e:
            print(f"Error with park {osm_id}: {e}")
            continue

    # Save min and max values for each metric for normalization
    min_int, max_int = min(integration_vals), max(integration_vals)
    min_choice, max_choice = min(choice_vals), max(choice_vals)
    min_degree, max_degree = min(degree_vals), max(degree_vals)
    min_reach, max_reach = min(reach_vals), max(reach_vals)
    min_area, max_area = min(park_areas), max(park_areas)

    # Generate influence zones
    print("Generating influence zones...")
    for osm_id, stats in tqdm(park_stats.items()):
        try:
            area_m2 = stats["area"]
            integration = stats["integration"]
            choice = stats["choice"]
            degree = stats["degree"]
            reach = stats["reach"]
            park_geom_proj = stats["geometry"]

            # Normalize the space syntax metrics
            int_norm = normalize(integration, min_int, max_int)
            choice_norm = normalize(choice, min_choice, max_choice)
            degree_norm = normalize(degree, min_degree, max_degree)
            reach_norm = normalize(reach, min_reach, max_reach)
            area_norm = normalize(area_m2, min_area, max_area)

            # Base radius from park = roughly 10-minute walk = roughly 800m
            # Get walkable graph from the park boundary
            walk_radius = 800
            ego_graph = get_boundary_nodes(G_proj, park_geom_proj, weight_attr, radius=walk_radius)

            # Applied weightings to the space syntax metrics depending on their level of importance
            weighted_int_norm = int_norm * 400
            weighted_choice_norm = choice_norm * 250
            weighted_degree_norm = degree_norm * 150
            weighted_reach_norm = reach_norm * 150
            weighted_area_norm = area_norm * 200

            # Applying each space syntax metric to further determine the park influence zone size
            influence_radius = (
                    weighted_int_norm + weighted_choice_norm + weighted_degree_norm +
                    weighted_reach_norm + weighted_area_norm
            )

            # Creating the influence zone geometry
            if ego_graph.number_of_edges() == 0:
                print(f"Empty edge graph for park {osm_id}, using buffered park.")
                zone_geom = park_geom_proj.buffer(300)
            else:
                # Get the original walkable graph
                edge_gdf = ox.graph_to_gdfs(ego_graph, nodes=False, edges=True)
                # Uniting road edges in the ego graph and creating convex hull
                # The shape is then expanded by the influence radius
                zone_geom = edge_gdf.unary_union.convex_hull.buffer(influence_radius).union(park_geom_proj.buffer(50))

            # Saving park influence zones
            zone = gpd.GeoDataFrame({
                "osm_id": [osm_id],
                "integration": [integration],
                "choice": [choice],
                "degree": [degree],
                "reach": [reach],
                "park_area_m2": [area_m2],
                "influence_radius": [influence_radius]
            }, geometry=[zone_geom], crs=G_proj.graph["crs"]).to_crs("EPSG:4326")

            influence_zones.append(zone.iloc[0])

        except Exception as e:
            print(f"Error generating zone for park {osm_id}: {e}")
            continue

    if influence_zones:
        result_gdf = gpd.GeoDataFrame(influence_zones)
        os.makedirs(output_dir, exist_ok=True)
        result_gdf.to_file(output_path, driver="GeoJSON")
        print(f"Saved influence zones to: {output_path}")
    else:
        print("No zones generated.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate park influence zones.")
    parser.add_argument("--county", required=True, type=str)
    args = parser.parse_args()
    compute_influence_zones(county=args.county)
