"""Build a self-contained MaxDirect OS trial with portable ASCII archive paths."""
import argparse
from pathlib import Path
import re
import subprocess
import zipfile

SOURCE = Path(__file__).resolve().parent
ROOT = SOURCE.parent
FIXTURES = ROOT / "交付/2026-12-01/澳洲二手电脑回收清单与识别核对.zip"
SAMPLES = [
    "survey-fleet.pdf", "school-lab.pdf", "design-office.xlsx",
    "training-centre.xlsx", "dockfern-handover.jpg", "kestrel-repair.jpg",
]


def server_modules():
    modules = set()
    pending = [SOURCE / "manifest-server.mjs"]
    while pending:
        module = pending.pop()
        if module in modules:
            continue
        modules.add(module)
        imports = re.findall(r"""(?:from\s+|import\s*)['"](\.[^'"]+\.mjs)['"]""", module.read_text(encoding="utf-8"))
        pending.extend((module.parent / name).resolve() for name in imports)
    return sorted(modules)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output.resolve()
    subprocess.run(["node", "build.cjs"], cwd=SOURCE, check=True)
    files = {"MaxDirect-OS.html": (ROOT / "采购入库 · 收货工作站.html").read_bytes()}
    for module in server_modules():
        files["server/" + module.relative_to(SOURCE).as_posix()] = module.read_text(encoding="utf-8").encode()
    for name in ["Getting-started.txt", "Start-MaxDirect.cmd", "shopify.env.example"]:
        content = (SOURCE / "trial" / name).read_text(encoding="utf-8")
        files[name] = (content.replace("\n", "\r\n") if name.endswith(".cmd") else content).encode()
    with zipfile.ZipFile(FIXTURES) as fixtures:
        for index, name in enumerate(SAMPLES, start=1):
            prefix = f"待上传/{index:02d}-"
            original, = [path for path in fixtures.namelist() if path.startswith(prefix)]
            files[f"samples/{index:02d}-{name}"] = fixtures.read(original)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp")
    with zipfile.ZipFile(temporary, "w") as archive:
        for name, data in sorted(files.items()):
            entry = zipfile.ZipInfo(name)
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, data)
    temporary.replace(output)
    print(output)


if __name__ == "__main__":
    main()
