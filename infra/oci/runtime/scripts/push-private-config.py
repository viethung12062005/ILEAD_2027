#!/usr/bin/env python3
"""Push the private pricing config to every place that holds it. Prints key names only, never values.

1. /opt/ilead/env/staging.env and prod.env on the OCI VM (what the live backend reads)
2. infra/terraform.tfvars (old Cloud Run stack) and backend/private-config.json in the main checkout

Every file is backed up first. Nothing is restarted. Only while CONFIG_VAULT_ID is not set: with the vault, the next
deployment replaces these files. Runbook: infra/oci/PRIVATE_CONFIG_RUNBOOK.md
Usage: python3 push-private-config.py [--check] [new-config.json]
"""
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
# The private files live only in the main checkout, also when this script runs from a linked worktree.
REPO = os.path.dirname(subprocess.run(["git", "-C", HERE, "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                      check=True, capture_output=True, text=True).stdout.strip())
TFVARS = os.environ.get("ILEAD_TFVARS", f"{REPO}/infra/terraform.tfvars")
LOCAL = os.environ.get("ILEAD_LOCAL_CONFIG", f"{REPO}/backend/private-config.json")
VM = f"{HERE}/ilead-vm.sh"
STAMP = time.strftime("%Y%m%d-%H%M%S")

# Runs on the VM. The new config arrives on stdin.
REMOTE = r'''
import json, os, shutil, sys
mode, stamp, folder = sys.argv[1], sys.argv[2], sys.argv[3]
new = sys.stdin.read().strip()
want = json.loads(new)
def diff(a, b, p=""):
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(set(a) | set(b)):
            q = p + "." + k if p else k
            if k not in a: out.append("added   " + q)
            elif k not in b: out.append("REMOVED " + q)
            else: out += diff(a[k], b[k], q)
        return out
    return [] if a == b else ["changed " + p]
KEY = "PRIVATE_CONFIG_JSON="
plan = []
for name in ("staging.env", "prod.env"):
    path = os.path.join(folder, name)
    lines = open(path, encoding="utf8").read().split("\n")
    at = [i for i, l in enumerate(lines) if l.startswith(KEY)]
    if len(at) != 1: sys.exit(name + ": expected one PRIVATE_CONFIG_JSON line, found " + str(len(at)) + ". Nothing changed.")
    old = lines[at[0]][len(KEY):].strip()
    if len(old) > 1 and old[0] == old[-1] == "'": old = old[1:-1]
    try: old = json.loads(old)
    except ValueError: sys.exit(name + ": the current value is not one line of JSON. Nothing changed.")
    d = diff(old, want)
    print("\n" + name + ": " + (str(len(d)) + " difference(s)" if d else "already up to date"))
    for x in d: print("  " + x)
    if d: plan.append((path, lines, at[0]))
if mode == "apply":
    for path, lines, i in plan:
        shutil.copy2(path, path + ".bak-" + stamp)
        lines[i] = KEY + new
        st = os.stat(path)
        fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf8") as f: f.write("\n".join(lines))
        if os.geteuid() == 0: os.chown(path + ".new", st.st_uid, st.st_gid)
        os.replace(path + ".new", path)
        print("updated " + path)
'''


def one_line(config):
    """Compact JSON that is safe in a compose env file and in an HCL string."""
    text = json.dumps(config, ensure_ascii=False, separators=(",", ":"))
    for ch in "$#'%":
        text = text.replace(ch, "\\u%04x" % ord(ch))
    if json.loads(text) != config or "\n" in text:
        sys.exit("The config could not be written as one line.")
    return text


def write_private(path, text):
    fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf8") as f:
        f.write(text)
    os.replace(path + ".new", path)


def update_tfvars(line):
    if not os.path.exists(TFVARS):
        print("SKIPPED", TFVARS, "(not on this machine)")
        return
    with open(TFVARS, encoding="utf8") as f:
        text = f.read()
    quoted = re.compile(r'^([ \t]*"?PRIVATE_CONFIG_JSON"?[ \t]*=[ \t]*)"(?:[^"\\\n]|\\.)*"', re.M)
    heredoc = re.compile(r'^([ \t]*"?PRIVATE_CONFIG_JSON"?[ \t]*=[ \t]*)<<-?[ \t]*(\w+)\n.*?\n[ \t]*\2[ \t]*$', re.M | re.S)
    for pattern in (quoted, heredoc):
        if len(pattern.findall(text)) == 1:
            shutil.copy2(TFVARS, f"{TFVARS}.bak-{STAMP}")
            write_private(TFVARS, pattern.sub(lambda m: m[1] + json.dumps(line, ensure_ascii=False), text))
            print("updated", TFVARS)
            return
    print("SKIPPED", TFVARS, "(no single PRIVATE_CONFIG_JSON value found; file unchanged)")


def vm(mode, line):
    # ilead-vm.sh logs in as shpops, the owner of the env files.
    command = "python3 -c %s %s %s /opt/ilead/env" % (shlex.quote(REMOTE), mode, STAMP)
    return subprocess.run([VM, "--", command], input=line, text=True).returncode


def main():
    args = [a for a in sys.argv[1:] if a != "--check"]
    if len(args) > 1 or any(a.startswith("-") for a in args):
        sys.exit(__doc__)
    source = args[0] if args else LOCAL
    with open(source, encoding="utf8") as f:
        config = json.load(f)
    if not config.get("vn") or not config.get("idg"):
        sys.exit("The new config needs vn and idg sections.")
    line = one_line(config)

    print("Comparing with the VM (names only)...")
    if vm("check", line):
        sys.exit("Stopped at the VM check. Nothing changed anywhere.")
    if "--check" in sys.argv:
        return
    if input("\nApply to staging, production and this machine? Type yes: ").strip() != "yes":
        sys.exit("Nothing changed.")
    if vm("apply", line):
        sys.exit("The VM update failed. Look at the VM with --check. Local files unchanged.")

    update_tfvars(line)
    if os.path.abspath(source) != os.path.abspath(LOCAL):
        if os.path.exists(LOCAL):
            shutil.copy2(LOCAL, f"{LOCAL}.bak-{STAMP}")
        write_private(LOCAL, json.dumps(config, ensure_ascii=False, indent=2) + "\n")
        print("updated", LOCAL)
    print("Done. The backend uses the new values after its container is created again (next deploy).")


if __name__ == "__main__":
    main()
