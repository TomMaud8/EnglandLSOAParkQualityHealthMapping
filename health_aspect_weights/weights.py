# Health aspect weight calculations
import pandas as pd

input_path = "activity_health_benefits.csv"
df = pd.read_csv(input_path)

# Get all unique specific health benefits for each health aspect in each activity category
weight_df = (
    df.groupby(['activity_category', 'health_aspect'])['specific_benefit']
    .nunique()
    .reset_index()
)
weight_df.columns = ['activity_category', 'health_aspect', 'num_benefits']

# Normalize counts
max_val = weight_df['num_benefits'].max()
weight_df['weight'] = weight_df['num_benefits'] / max_val

# Save health aspect weights
output_path = "activity_health_weights.csv"
weight_df.to_csv(output_path, index=False)
print(f"Weights saved to {output_path}")
