import hashlib, json, os, re, subprocess, tempfile, urllib.request, urllib.error, urllib.parse
from pathlib import Path

REPO = "pierros1402/Ai-MatchLab-ultra-ui-new"
PREFIX = "refs/heads/evidence/three-plan-combined-"
LEDGER = "refs/heads/evidence/drive-receipt-"
MAX = 32 * 1024 * 1024
FOLDER = "17WzC289HNfuIEwdW-IxtIuNBwDaWgRc0"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def validate_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{10,200}", value):
        raise ValueError("invalid Drive ID")
    return value

def archive_one(data, sha, get_id, allocate, persist_id, read, upload):
    if len(data) > MAX or digest(data) != sha:
        raise ValueError("source digest or size")
    file_id = get_id()
    if file_id is None:
        file_id = persist_id(validate_id(allocate()))
    file_id = validate_id(file_id)
    existing = read(file_id)
    if existing is None:
        # A retry always targets the same preallocated ID. A failed/ambiguous
        # upload is reconciled by readback, not by allocating another ID.
        try:
            upload(file_id, data, sha)
        except Exception:
            pass
        existing = read(file_id)
    if existing is None or existing != data:
        raise RuntimeError("archive readback HOLD")
    return file_id

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class Drive:
    def __init__(self, token):
        if not token or any(c.isspace() for c in token):
            raise ValueError("missing access token")
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())
    def call(self, endpoint, method="GET", body=None, content_type=None, missing=False):
        headers = {"Authorization": "Bearer " + self.token}
        if content_type: headers["Content-Type"] = content_type
        req = urllib.request.Request("https://www.googleapis.com/" + endpoint, data=body, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=60) as response:
                data = response.read(MAX+1)
                if len(data)>MAX: raise ValueError("response too large")
                return data
        except urllib.error.HTTPError as e:
            if missing and e.code == 404: return None
            raise RuntimeError("Drive HTTP " + str(e.code)) from None
    def allocate(self):
        return json.loads(self.call("drive/v3/files/generateIds?count=1&space=drive"))["ids"][0]
    def read(self, file_id):
        file_id=validate_id(file_id)
        metadata=self.call("drive/v3/files/"+file_id+"?fields=id,parents,trashed,mimeType", missing=True)
        if metadata is None: return None
        m=json.loads(metadata)
        if m.get("id")!=file_id or m.get("parents")!=[FOLDER] or m.get("trashed") is not False or m.get("mimeType")!="application/zip":
            raise ValueError("Drive metadata mismatch")
        return self.call("drive/v3/files/"+file_id+"?alt=media")
    def upload(self, file_id, data, sha):
        boundary="matchlab_"+sha
        if boundary.encode() in data: raise ValueError("multipart boundary collision")
        meta=json.dumps({"id":file_id,"name":"AI_MATCHLAB_ABC_QUALIFICATION_"+sha+".zip","parents":[FOLDER],"mimeType":"application/zip"}).encode()
        b=boundary.encode()
        body=b"--"+b+b"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+meta+b"\r\n--"+b+b"\r\nContent-Type: application/zip\r\n\r\n"+data+b"\r\n--"+b+b"--\r\n"
        self.call("upload/drive/v3/files?uploadType=multipart", "POST", body, "multipart/related; boundary="+boundary)

def git(*args, cwd):
    return subprocess.check_output(["git","-C",str(cwd),*args], timeout=120)

def run():
    if os.environ.get("AIML_DRIVE_ARCHIVE_ENABLED")!="1":
        print("DISABLED"); return
    if os.environ.get("GITHUB_REPOSITORY")!=REPO or os.environ.get("GITHUB_REF_NAME")!="main" or os.environ.get("GITHUB_EVENT_NAME") not in ("schedule","workflow_dispatch"):
        raise RuntimeError("scope denied")
    drive=Drive(os.environ.get("AIML_DRIVE_ACCESS_TOKEN"))
    with tempfile.TemporaryDirectory() as tmp:
        cwd=Path(tmp)
        git("init","-q",cwd=cwd)
        git("config","user.name","github-actions[bot]",cwd=cwd)
        git("config","user.email","41898282+github-actions[bot]@users.noreply.github.com",cwd=cwd)
        git("remote","add","origin","https://github.com/"+REPO+".git",cwd=cwd)
        refs=git("ls-remote","--refs","origin",PREFIX+"*",cwd=cwd).decode().splitlines()
        failures=0
        for line in refs:
            commit,ref=line.split("\t")
            sha=ref.removeprefix(PREFIX)
            if not re.fullmatch(r"[a-f0-9]{64}",sha): continue
            try:
                git("fetch","--no-tags","origin",ref,cwd=cwd)
                if git("rev-parse","FETCH_HEAD",cwd=cwd).decode().strip()!=commit: raise ValueError("source moved")
                data=git("show",commit+":evidence/original.zip",cwd=cwd)
                ledger=LEDGER+sha
                def get_id():
                    refs=git("ls-remote","--refs","origin",ledger,cwd=cwd)
                    if not refs: return None
                    git("fetch","--no-tags","origin",ledger,cwd=cwd)
                    entry=json.loads(git("show","FETCH_HEAD:receipt.json",cwd=cwd))
                    if entry.get("sha256")!=sha or entry.get("folder")!=FOLDER: raise ValueError("ledger mismatch")
                    return validate_id(entry["fileId"])
                def persist_id(file_id):
                    blob= subprocess.check_output(["git","-C",str(cwd),"hash-object","-w","--stdin"],input=json.dumps({"sha256":sha,"folder":FOLDER,"fileId":file_id}).encode()).strip()
                    tree=subprocess.check_output(["git","-C",str(cwd),"mktree"],input=b"100644 blob "+blob+b"\treceipt.json\n").decode().strip()
                    commit=git("commit-tree",tree,"-m","Reserve Drive archive ID",cwd=cwd).decode().strip()
                    subprocess.run(["git","-C",str(cwd),"push","origin",commit+":"+ledger],timeout=120,check=False)
                    winner=get_id()
                    if winner is None: raise RuntimeError("reservation HOLD")
                    return winner
                archive_one(data,sha,get_id,drive.allocate,persist_id,drive.read,drive.upload)
                print("VERIFIED",sha)
            except Exception:
                failures+=1
                print("HOLD",sha)
        if failures: raise RuntimeError("archive operations pending")

if __name__=="__main__":
    run()
