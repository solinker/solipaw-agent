# Find low-stock items across two catalog pages

[Back to SoliPaw](../README.md) · [简体中文](quickstart.zh-CN.md)

This example joins four products from a local website with a CSV inventory. The data is fictional. The screenshot in the README uses scripted model replies. Your model may choose different steps.

## 1. Import the inventory

[Start the desktop app](../README.md#quick-start) and choose **Skip sign-in and use locally**.

1. Enable **File Tools** in **Agent plugins → Built-in plugins**.
2. In **New conversation → Files**, choose [inventory.csv](../examples/inventory.csv) from the repository.
3. Check for four rows and the first code `001`. Click **Import table**. Reopen **Files** to view the imported table.

This step runs locally without a model. [File Tools](../packages/file-tools/README.md) accepts CSV, JSON and XLSX files up to 4 MiB each.

## 2. Collect the catalog

In **Set up models → Custom provider**, enter an OpenAI-compatible API base URL, model ID and API key if required. Use HTTPS or loopback HTTP and a model with streaming Chat Completions and tool calling. Requests include recent chat history and system instructions and may incur charges.

Return to the same chat. Under **Default browser → Local browsers**, choose Chrome, Edge or Chromium. SoliPaw opens a separate profile. This example works without the separately distributed m159 kernel.

In a second terminal at the repository root, start the [sample website](../examples/catalog.mjs).

```sh
node examples/catalog.mjs
```

Replace `<URL>` with the full local address printed in the terminal. Send this message in chat.

> Open `<URL>` and collect both pages of the catalog into one table.

The first navigation can run immediately. Review the page read before sharing the first snapshot with the model. Check that the proposed next address ends in `/catalog/2`, then click **Approve collection**. Batch collection sends the model only counts for subsequent pages.

Check for **2/2 pages** and **4 rows** in **Preview and export**. Stop the sample server with Ctrl+C.

## 3. Match the tables and export

1. Enable **Data Tools** in **Agent plugins**. Under **Permissions**, turn on **Analyze tables** and **Prepare exports**.
2. Return to the same chat. Click **Data** and select the CSV inventory and the collected catalog. Confirm access for the next message.

> Join the catalog and inventory on Code. Keep items with Quantity below 6 and prepare an Excel export.

Check the matching items in the preview before clicking **Export to Excel**.

| Code | Item | Quantity |
| --- | --- | ---: |
| `001` | Notebook | 5 |
| `003` | Folder | 2 |

Data Tools processes rows locally. Column names, counts, group names and statistics may reach your model provider and reveal sensitive values. Up to eight tables stay in memory for at most 30 minutes each. Export before quitting or switching workspaces.
