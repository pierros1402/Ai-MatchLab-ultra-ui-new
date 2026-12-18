#!/usr/bin/env python3
"""Exercise the actual shared push helper using disposable local Git remotes only."""
import os
import pathlib
import subprocess
import tempfile

HELPER = pathlib.Path(__file__).with_name("git-push-rebase-retry.sh").resolve()
LEASE = "data/fixture-occurrence-admission-lease.json"
MANIFEST = "data/fixture-occurrence-supersessions.json"
TEMP_MANIFEST = MANIFEST + ".private-activation-tmp"
CASES = ("clean", "untracked-lease", "untracked-manifest", "staged", "committed",
         "removed-from-index", "dangling-symlink", "temporary", "remote-race")

def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.DEVNULL).decode().strip()

def put(repo, path, value):
    p = repo / path
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(value)

for case in CASES:
    with tempfile.TemporaryDirectory(prefix="matchlab-publication-fence-") as root:
        root = pathlib.Path(root)
        bare, work = root / "remote.git", root / "writer"
        bare.mkdir(); work.mkdir()
        git(bare, "init", "--bare", "-q", "--initial-branch=main")
        git(work, "init", "-q", "--initial-branch=main")
        git(work, "config", "user.name", "Fence Test")
        git(work, "config", "user.email", "test@invalid")
        put(work, "data/base.json", "{}")
        git(work, "add", "."); git(work, "commit", "-qm", "base")
        git(work, "remote", "add", "origin", str(bare)); git(work, "push", "-u", "origin", "main")
        base = git(bare, "rev-parse", "main")
        put(work, "data/normal.json", "{}")
        git(work, "add", "."); git(work, "commit", "-qm", "ordinary candidate")
        expected_remote = base
        if case == "untracked-lease": put(work, LEASE, "{}")
        if case == "untracked-manifest": put(work, MANIFEST, "{}")
        if case == "staged": put(work, LEASE, "{}"); git(work, "add", LEASE)
        if case in ("committed", "removed-from-index"):
            put(work, MANIFEST, "{}"); git(work, "add", MANIFEST); git(work, "commit", "-qm", "private material")
            if case == "removed-from-index": git(work, "rm", MANIFEST)
        if case == "dangling-symlink": (work / LEASE).symlink_to("nonexistent")
        if case == "temporary": put(work, TEMP_MANIFEST, "{}")
        if case == "remote-race":
            other = root / "other"
            subprocess.run(["git","clone","-q",str(bare),str(other)],check=True)
            git(other,"config","user.name","Other Test");git(other,"config","user.email","other@invalid")
            put(other,LEASE,"{}");git(other,"add",LEASE);git(other,"commit","-qm","simulated competing writer")
            git(other,"push","origin","main")
            expected_remote=git(bare,"rev-parse","main")
        env = os.environ | {"GITHUB_REF_NAME":"main","PUSH_RETRY_ATTEMPTS":"2","RUNNER_TEMP":str(root),
                            "GITHUB_WORKSPACE":str(work),"PUSH_RETRY_PLAN_C_AUDIT_ONLY":"0"}
        r = subprocess.run(["bash",str(HELPER)],cwd=work,env=env,capture_output=True,text=True)
        if case == "clean":
            assert r.returncode==0,r.stdout+r.stderr
            assert git(bare,"rev-parse","main")==git(work,"rev-parse","HEAD")
        else:
            assert r.returncode!=0 and "OCCURRENCE_PRIVATE_MATERIAL_PUBLICATION_HOLD" in r.stdout+r.stderr,(case,r.stdout,r.stderr)
            assert git(bare,"rev-parse","main")==expected_remote
        print(case+": PASS",flush=True)
print("OCCURRENCE_PUBLICATION_FENCE_TESTS=9/9 PASS")


# These checks never contact a remote. The exact immutable release may differ
# from HEAD, while the direct push check must include the working tree/index.
with tempfile.TemporaryDirectory(prefix="matchlab-publication-ref-") as root:
    work = pathlib.Path(root)
    git(work, "init", "-q", "--initial-branch=main")
    git(work, "config", "user.name", "Fence Test")
    git(work, "config", "user.email", "test@invalid")
    put(work, "data/base.json", "{}")
    git(work, "add", "."); git(work, "commit", "-qm", "clean")
    clean = git(work, "rev-parse", "HEAD")

    def guard(label, args, expected, marker=None):
        r = subprocess.run(["bash", str(HELPER), *args], cwd=work,
                           capture_output=True, text=True)
        assert (r.returncode == 0) == expected, (label, r.stdout, r.stderr)
        if marker:
            assert marker in r.stdout + r.stderr, (label, r.stdout, r.stderr)
        print(label + ": PASS", flush=True)

    hold = "OCCURRENCE_PRIVATE_MATERIAL_PUBLICATION_HOLD"
    guard("clean-direct-no-remote", ["--guard-only"], True)
    guard("clean-immutable-ref", ["--guard-ref", clean], True)
    guard("symbolic-ref-rejected", ["--guard-ref", "HEAD"], False)
    guard("unknown-ref-rejected", ["--guard-ref", "0" * 40], False)
    guard("missing-ref-rejected", ["--guard-ref"], False)
    guard("unknown-mode-rejected", ["--invalid"], False)
    put(work, LEASE, "{}")
    guard("dirty-direct-rejected", ["--guard-only"], False, hold)
    guard("clean-immutable-ref-with-dirty-worktree", ["--guard-ref", clean], True)
    git(work, "add", LEASE); git(work, "commit", "-qm", "private lease")
    private = git(work, "rev-parse", "HEAD")
    git(work, "rm", LEASE); git(work, "commit", "-qm", "remove private lease")
    guard("private-old-ref-rejected-from-clean-head", ["--guard-ref", private], False, hold)
    guard("clean-current-ref", ["--guard-ref", git(work, "rev-parse", "HEAD")], True)
    for path in (MANIFEST, TEMP_MANIFEST):
        put(work, path, "{}"); git(work, "add", path); git(work, "commit", "-qm", "private")
        guard("private-ref:" + path, ["--guard-ref", git(work, "rev-parse", "HEAD")], False, hold)
        git(work, "rm", path); git(work, "commit", "-qm", "remove private")
print("OCCURRENCE_PUBLICATION_REF_TESTS=12/12 PASS")

# The shared runtime sync wrapper must stop before any network call. A fake
# curl exits immediately; no real Engine URL or credential is contacted.
with tempfile.TemporaryDirectory(prefix="matchlab-runtime-fence-") as root:
    work = pathlib.Path(root)
    git(work, "init", "-q", "--initial-branch=main")
    git(work, "config", "user.name", "Fence Test")
    git(work, "config", "user.email", "test@invalid")
    put(work, "data/base.json", "{}")
    git(work, "add", "."); git(work, "commit", "-qm", "clean")
    clean = git(work, "rev-parse", "HEAD")
    put(work, LEASE, "{}")
    git(work, "add", LEASE); git(work, "commit", "-qm", "private")
    private = git(work, "rev-parse", "HEAD")
    fake = work / "bin" / "curl"
    fake.parent.mkdir()
    fake.write_text("#!/bin/sh\necho MOCK_NETWORK_REQUEST >&2\nexit 79\n")
    fake.chmod(0o755)
    sync = HELPER.with_name("sync-public-snapshot.sh")
    env = os.environ | {"PATH": str(fake.parent) + os.pathsep + os.environ["PATH"],
                        "CRON_SECRET": "isolated-test-no-real-secret"}
    for label, ref, expected in (("runtime-clean", clean, True),
                                 ("runtime-private", private, False),
                                 ("runtime-unknown", "0" * 40, False)):
        r = subprocess.run(["bash", str(sync), "2026-12-18", ref], cwd=work,
                           env=env, capture_output=True, text=True)
        assert r.returncode != 0
        assert ("MOCK_NETWORK_REQUEST" in r.stderr) == expected, (label, r.stdout, r.stderr)
        print(label + ": PASS", flush=True)
print("OCCURRENCE_RUNTIME_FENCE_TESTS=3/3 PASS")
