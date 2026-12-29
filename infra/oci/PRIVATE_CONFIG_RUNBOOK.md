# Runbook: change backend settings (fees, deadlines, fines, bank details, passwords)

All settings of the live backend are in the **private** repository `ilead-infra`. Change them there with a pull request; its README has the steps. This repository is public: never put a real amount, date, bank detail or name in code, tests, commits or pull requests.

## How a setting reaches the site

1. A pull request in `ilead-infra` shows the plan. The merge writes the settings to OCI Vault (`ilead-staging-env`, `ilead-prod-env`).
2. The merge starts **Deploy (OCI)** here with `config_only`: the image that runs now is started again with the new settings. No test, build or web deploy, so it takes a few minutes. Approve staging, check it, then approve production.
3. On the VM, `infra/oci/ci/on-vm.sh` reads the vault with the identity of the machine, checks the names in `infra/oci/ci/required-env.txt`, replaces `/opt/ilead/env/<env>.env` (the old file stays as `.prev`) and does the normal blue-green switch. If the new container is not healthy, the old one keeps running and the old file is put back.

Do not edit the files on the VM: the next deployment replaces them. `infra/terraform.tfvars` belongs to the old Cloud Run stack and changes nothing in production.

## A backend change that needs a new setting

1. In `ilead-infra`: add the value, give the pull request the label `backend-next`, merge it. The value waits in the vault and nothing restarts.
2. Here: add the name to `infra/oci/ci/required-env.txt` if the backend cannot start without it, then merge the backend change. That deployment picks up the image and the settings together.

If step 1 was forgotten, the deployment stops with the missing name and the site stays as it was.

## Verify

1. Fee Policy page: the "Pay by" date of each round, late fine, last day to cancel. Look at the Vietnam and the international page.
2. Admin > Registration rounds: the right rounds are open. Rounds are set there, not in the settings.
3. Admin > Settings > E-mail templates > "Result: Pass": press Preview. If the line above the editor says "Last saved by", a saved template replaces the built-in text.

## Problems

| What you see | Cause and fix |
| --- | --- |
| `STOPPED, nothing changed. Not in the vault` | Merge the `ilead-infra` change, then run the deployment again |
| The site still shows the old value | The deployment waits for approval, or the pull request had the label `backend-next`. Run Deploy (OCI) with `config_only` |
| A wrong value is live | Revert the pull request in `ilead-infra` and merge the revert |
| The vault cannot be read | `gh variable delete CONFIG_VAULT_ID -R viethung12062005/ILEAD_2027`. Deployments then use the files on the VM as they are; `runtime/scripts/push-private-config.py` edits those. Set the variable again when the vault works |
