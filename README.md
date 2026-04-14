# Space Nerd Family Artemis II Updates

This is a small Node website for `space-nerd-family.azurewebsites.net`. It runs on Azure Functions, refreshes Artemis II mission updates every two hours with a timer trigger, then shows Azure OpenAI-generated child-friendly summaries and NASA images.

## One-time Azure provisioning

The repository includes a manual GitHub Actions workflow that creates:

- Azure Function App for `space-nerd-family.azurewebsites.net`
- Azure Storage account for Function App runtime data and the shared update cache
- Azure OpenAI account
- Azure OpenAI chat model deployment named `artemis-kid-summary`
- App settings needed by the website

To use it:

1. Create a GitHub Actions secret named `AZURE_CREDENTIALS` with Azure service principal JSON for a principal that can create resource groups, Function Apps, storage accounts, and Azure OpenAI resources.
2. Run **Provision Azure resources** from the Actions tab.
3. Use the default resource group and region, or choose a region where Azure OpenAI and the selected model are available.

The provision workflow configures these app settings:

| Setting | Purpose |
| --- | --- |
| `AZURE_OPENAI_ENDPOINT` | Azure OpenAI endpoint |
| `AZURE_OPENAI_API_KEY` | Azure OpenAI API key stored as a Function App setting |
| `AZURE_OPENAI_DEPLOYMENT` | Chat deployment used for kid-friendly summaries |
| `AZURE_OPENAI_API_VERSION` | Azure OpenAI API version |
| `REFRESH_TOKEN` | Required token for manual `/api/refresh` calls |

The default model is `gpt-5.4-mini` version `2026-03-17`. If your region does not support that GPT-5.4 model/version, update `AZURE_OPENAI_MODEL` and `AZURE_OPENAI_MODEL_VERSION` in `.github/workflows/provision-azure.yml`.

## Deploy app code with GitHub Actions

1. In the Azure Portal, open the `space-nerd-family` Function App.
2. Go to **Overview** and download the **Publish profile**.
3. In GitHub, open the repository settings and add an Actions secret named `AZURE_WEBAPP_PUBLISH_PROFILE`.
4. Paste the entire publish profile XML into that secret.
5. Push to the `main` branch, or run **Deploy Space Nerd Family Function App** from the Actions tab.

The workflow installs Node 20 dependencies, checks the JavaScript files, and deploys the app. The deployed app refreshes mission data at startup and every two hours using Azure OpenAI.

## Azure Function App settings

The Function App uses:

| Setting | Value |
| --- | --- |
| Runtime stack | Node 20 |
| Functions runtime | v4 |
| Timer schedule | `0 0 */2 * * *` |

The update cache is stored in the Function App storage account container named `space-updates`. Local runs still use the filesystem cache unless `AzureWebJobsStorage` is set.

## Local commands

```bash
npm ci
npm run predeploy
npm start
```

`npm run refresh` requires Azure OpenAI environment variables to be set locally.
