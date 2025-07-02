# Python script calculating the health weights to use for health outcome scoring

import pandas as pd

# Load the CSV file
file_path = "health_mapping.csv"
df = pd.read_csv(file_path)

# Fill down missing values in 'Activity Category'
df['Activity Category'] = df['Activity Category'].fillna(method='ffill')

# Group by activity category and health outcome to count occurrences
burden_counts = df.groupby(['Activity Category', 'Health Burden Improvement']).size().unstack(fill_value=0)

# Normalize the counts per activity category
burden_normalized = burden_counts.div(burden_counts.sum(axis=1), axis=0)

# Save output
output_csv_path = "health_weights.csv"
burden_normalized.to_csv(output_csv_path)

print(f"Health outcome weights saved to: {output_csv_path}")
