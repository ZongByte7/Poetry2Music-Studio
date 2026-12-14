"""One user-visible short recording on a Studio-managed local ACE-Step instance."""
import argparse
import array
import io
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.wavfile import inspect_wave


def gpu():
    result = subprocess.run(["nvidia-smi", "--query-gpu=temperature.gpu,memory.used",
                             "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=6, check=True)
    temperature, memory = result.stdout.splitlines()[0].split(",")
    return float(temperature), int(memory.strip())


def stop_model():
    script = Path(__file__).with_name("stop_ace_step.ps1")
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned",
                    "-File", str(script)], timeout=15, check=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--studio", default="http://127.0.0.1:5173")
    parser.add_argument("--use-configured-planner", action="store_true",
                        help="Allow the configured external planner to analyze and revise this public poem.")
    parser.add_argument("--project", help="Resume this acceptance poem before its first music job.")
    args = parser.parse_args()
    if urlparse(args.studio).hostname not in ("127.0.0.1", "localhost"):
        raise SystemExit("This acceptance test is for the local Studio.")
    owner = Path(__file__).resolve().parents[1] / ".runtime" / "ace.json"
    if not owner.is_file():
        raise SystemExit("Start the local service with scripts/start_ace_step.ps1 before this monitored run.")
    with httpx.Client(base_url=args.studio + "/api/", trust_env=False, timeout=httpx.Timeout(780, connect=5)) as client:
        def post(path, data=None):
            resp = client.post(path, json=data)
            if not resp.is_success:
                raise RuntimeError(f"{path}: {resp.status_code} {resp.json().get('detail')}")
            return resp.json()
        services = client.get("services").raise_for_status().json()
        if services["ace_mode"] != "local" or not services["ace_online"]:
            raise SystemExit("Start local ACE-Step before the acceptance run.")
        if services["llm_mode"] != "mock" and not args.use_configured_planner:
            raise SystemExit("External planning requires --use-configured-planner.")
        temperature, memory = gpu()
        if temperature >= 84:
            raise SystemExit("GPU is already at the acceptance test temperature limit.")
        temps, ram = [temperature], [memory]
        fixture = {"poem": {"title": "鹿柴", "author": "王维", "dynasty": "唐",
                       "original_text": "空山不见人，但闻人语响。\n返景入深林，复照青苔上。"},
                       "user_requirements": {"music_style": "清疏的室内民谣", "instruments": ["古琴"],
                                             "vocal_preference": "中文轻声独唱", "audio_duration": 15}}
        project = (client.get("projects/" + args.project).raise_for_status().json()
                   if args.project else post("projects", fixture))
        path = "projects/" + project["id"]
        if (project["jobs"] or project["source"]["poem"]["original_text"] != fixture["poem"]["original_text"]
                or project["source"]["user_requirements"]["audio_duration"] != 15):
            raise SystemExit("This project is not a pending acceptance recording.")
        print("Studio project:", project["id"], flush=True)
        planned = project if project["head"] else post(path + "/analyze")
        instruction = "温柔一些，速度 76 BPM，配器用古琴和箫。"
        revised = (planned if planned["current"]["note"].get("instruction") == instruction
                   else post(path + "/revise", {"version_id": planned["head"], "instruction": instruction}))
        print("Planning and revision complete:", services["llm_model"], flush=True)
        frozen = post(path + "/confirm", {"version_id": revised["head"]})
        queued = post(path + "/generate", {"version_id": frozen["head"]})
        job_id = queued["jobs"][0]["id"]
        started = time.monotonic()
        try:
            while True:
                temp, used = gpu()
                temps.append(temp)
                ram.append(used)
                if temp >= 84 or time.monotonic() - started > 300:
                    raise RuntimeError("Temperature limit or five-minute wall-clock limit reached.")
                record = client.get(path).raise_for_status().json()
                job = next(j for j in record["jobs"] if j["id"] == job_id)
                if job["state"] == "FAILED":
                    raise RuntimeError(job["error"])
                if job["state"] == "COMPLETED":
                    break
                time.sleep(1.5)
        except BaseException:
            stop_model()
            print("Peak GPU temperature and memory:", max(temps), max(ram), flush=True)
            raise
        response = client.get("assets/" + job["asset_id"]).raise_for_status()
        track = inspect_wave(io.BytesIO(response.content))
        duration, sample_rate, channels = track.seconds, track.rate, track.channels
        sound = response.content[track.offset:track.offset + track.length]
        if duration < 10 or job["mode"] != "local" or not any(sound):
            raise RuntimeError("Missing full-length local audio.")
        fmt = {(1, 16): "h", (1, 32): "i", (3, 32): "f", (3, 64): "d"}.get((track.codec, track.bits))
        peak = None
        if fmt:
            samples = array.array(fmt, sound)
            if not all(math.isfinite(x) for x in samples):
                raise RuntimeError("Audio contains non-finite samples.")
            peak = max(abs(x) for x in samples) / (1 if track.codec == 3 else 2**(track.bits-1))
            if not peak:
                raise RuntimeError("Silent audio.")
        result = {"project": project["id"], "job": job_id, "asset": job["asset_id"], "seconds": duration,
                  "rate_hz": sample_rate, "channels": channels, "bytes": len(response.content), "normalized_peak": peak,
                  "gpu_temp_start_c": temps[0], "gpu_temp_max_c": max(temps),
                  "gpu_memory_start_mib": ram[0], "gpu_memory_max_mib": max(ram), "samples": len(temps),
                  "wall_seconds": round(time.monotonic()-started, 1), "planning": services["llm_mode"],
                  "planner_model": services["llm_model"],
                  "music": job["model"], "state": job["state"]}
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

