# Runbook: change fees, deadlines, fines or policy text

Use this every time an amount, a fee deadline, a fine, a cancellation date or a policy sentence changes. This repository is public: never put a real amount, date, bank detail or name in code, tests, commits or pull requests.

## Where the value lives

| Copy | Read by | Matters? |
| --- | --- | --- |
| `PRIVATE_CONFIG_JSON` in `/opt/ilead/env/prod.env` on the VM | production backend | **Yes, this is the live one** |
| `PRIVATE_CONFIG_JSON` in `/opt/ilead/env/staging.env` on the VM | staging backend | Yes, for staging |
| `backend/private-config.json` (gitignored, main checkout) | local backend | The copy you edit |
| `PRIVATE_CONFIG_JSON` in `infra/terraform.tfvars` (gitignored) | the old Cloud Run stack | No. Kept equal so nobody copies an old value back |

Three facts cause most of the lost time:

1. **Changing `terraform.tfvars` does not change production.** The live backend runs on the VM. Do not run `terraform apply` in `infra/` for a fee change.
2. **Changing the env file does not change a running container.** Docker reads it when the container is created. `docker restart` is not enough; the container must be created again.
3. **Do not run `export-env-local.sh` again.** It was for the move to the VM. It rebuilds the env files from the old Cloud Run secrets and would bring old values back.

These are **not** in the private config: round dates, open and closed rounds and the packages of a round are set in Admin > Registration rounds (defaults in `backend/site-config.js`). Bank account values are separate env variables (`BANK_*`, `IDG_BANK_*`).

## Steps

### 1. Edit the config

Copy `backend/private-config.json` to a new file outside the repository, `chmod 600` it, and edit that copy. The same fact is often written in several places. Change all of them:

| Change | Keys |
| --- | --- |
| Fee deadline of a round | `vn.feeDeadlines.rounds[]` (`deadline` **and** `label`; `roundIds` must hold the round id) and `vn.paymentDeadlines` |
| Late fine, Vietnam | `vn.feeDeadlines.lateFineVnd`, `vn.lateFine.baseVnd`, `vn.lateFine.merchVnd`, `vn.policy.late` |
| Late fine, IDG | `idg.lateFineVnd`, `idg.lateFineUsdApprox`, `idg.policy.late` |
| Days to pay, IDG | `idg.bankHoldDays`, `idg.policy.transfer` |
| Last day to cancel | `vn.cancellation.cutoff` or `idg.cancellation.cutoff`, `idg.noCancelAfter`, `policy.cancellation`, `policy.substitution`, `faq` |
| Fine for a violator's LC | `vn.violatorFineVnd` |
| Price of a package | `vn.prices.<package>.<region>` or `idg.feeVnd` and `idg.feeUsd` |

A deadline earlier than the last day of its round is ignored, and that round then shows no date. Times need `+07:00`.

### 2. Compare, then push

```bash
python3 infra/oci/runtime/scripts/push-private-config.py --check ~/new-config.json   # read only
python3 infra/oci/runtime/scripts/push-private-config.py ~/new-config.json
```

The script prints the **names** of the keys that differ in staging and production, never the values. Read the list before typing `yes`:

- Only the keys you meant to change should appear.
- `REMOVED x` means the server has a key your file lacks. Someone changed the server without updating the local copy. Stop and add that key to your file.

It backs up every file next to the original (`.bak-<time>`) and then updates staging, production, `terraform.tfvars` and `backend/private-config.json`.

### 3. Create the containers again

If a backend release is about to be deployed, do nothing: the deploy creates new containers and picks the values up.

With no release waiting, run the current image again. This is a normal blue-green switch without downtime. Staging first:

```bash
infra/oci/runtime/scripts/ilead-vm.sh -- 'E=staging; C=$(cat /opt/ilead/state/$E.color); bash /opt/ilead/scripts/deploy-blue-green.sh $E "$(docker inspect -f "{{.Config.Image}}" ilead-api-$E-$C)"'
```

Check staging, then run the same line with `E=prod`.

### 4. Verify

1. Fee Policy page: the "Pay by" date of each round, late fine, last day to cancel. Look at the Vietnam and the international page.
2. Admin > Registration rounds: the right rounds are open.
3. Admin > Settings > E-mail templates > "Result: Pass": press Preview. Amount, deadline and fine come from the config. If the line above the editor says "Last saved by", a saved template replaces the built-in text, so wording changes in the code do not reach that mail until someone edits the saved text.

## Roll back

Put the backup back, then repeat step 3:

```bash
infra/oci/runtime/scripts/ilead-vm.sh -- 'ls -1 /opt/ilead/env/'
infra/oci/runtime/scripts/ilead-vm.sh -- 'cp -p /opt/ilead/env/prod.env.bak-<time> /opt/ilead/env/prod.env'
```

Delete old backups when the change is confirmed: they hold secrets.

## Problems

| What you see | Cause and fix |
| --- | --- |
| The page still shows the old value | The container was not created again. Do step 3 |
| The backend does not start, log says the private config is not valid JSON or is required | The env line is broken. Roll back, then push with the script |
| `expected one PRIVATE_CONFIG_JSON line` | The env file has none or two. Fix the file by hand on the VM, then run the script |
| A round shows no "Pay by" date | No entry with its round id, or the deadline is before the end of the round |
| `SKIPPED terraform.tfvars` | The value is not written as text there. Harmless: production does not read it |
| A text on the site is old but the amount is right | The sentence is in `policy` or `faq`, not the number key. See the table in step 1 |
