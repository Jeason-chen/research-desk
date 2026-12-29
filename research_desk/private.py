"""Manage the optional per-user tsnet process. Keep credentials out of desk backups."""
import json
import os
from pathlib import Path
import subprocess
import threading


class PrivateAccess:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.program = self.directory / ("desk-private.exe" if os.name == "nt" else "desk-private")
        self.file = self.directory / "access.json"
        self.lock = threading.RLock()
        self.process = None
        self.status = {}

    def policy(self):
        if not self.file.is_file():
            return {"Enabled": False, "Allowed": {}}
        config = json.loads(self.file.read_bytes())
        if (not isinstance(config, dict) or set(config) != {"Enabled", "Allowed"}
                or type(config.get("Enabled")) is not bool
                or not isinstance(config.get("Allowed"), dict) or len(config["Allowed"]) > 5
                or not all(k and isinstance(v, str) and v for k, v in config["Allowed"].items())):
            raise ValueError("设备授权记录格式错误")
        return config

    def snapshot(self):
        with self.lock:
            cfg = self.policy()
            status = self.status
            if self.process is None or self.process.poll() is not None:
                status = {"Phase": "Failed" if cfg["Enabled"] else "Off"}
            return {**status, **cfg, "Installed": self.program.is_file()}

    def _receive(self, process):
        try:
            with process.stdout as stream:
                for line in stream:
                    value = json.loads(line)
                    with self.lock:
                        if process is self.process:
                            self.status = value
        except (ValueError, OSError):
            if process.poll() is None:
                process.terminate()

    def resume(self):
        with self.lock:
            if not self.program.is_file() or not self.policy()["Enabled"]:
                return
            if self.process is not None and self.process.poll() is None:
                return
            self.stop()
            self.status = {"Phase": "Starting"}
            env = {k: v for k, v in os.environ.items() if not k.startswith(("TS_", "TSNET_"))}
            self.process = subprocess.Popen(
                [str(self.program)], cwd=self.directory, env=env, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            threading.Thread(target=self._receive, args=(self.process,), daemon=True).start()

    def stop(self):
        with self.lock:
            process, self.process = self.process, None
            if process is not None:
                process.stdin.close()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()

    def change(self, request):
        with self.lock:
            cfg = self.policy()
            action = request["action"]
            device = request.get("device")
            if action == "enable" and self.program.is_file():
                cfg["Enabled"] = True
            elif action == "disable":
                self.stop()
                cfg["Enabled"] = False
            elif (action == "allow" and cfg["Enabled"] and self.status.get("Phase") == "Running"
                  and device in self.snapshot().get("Devices", {})):
                if len(cfg["Allowed"]) >= 5:
                    raise ValueError("最多授权五台设备，请先撤销一台。")
                cfg["Allowed"][device] = self.status["Devices"][device]
            elif action == "revoke" and device in cfg["Allowed"]:
                del cfg["Allowed"][device]
            else:
                raise ValueError("设备不可用，请刷新列表。")
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(cfg), encoding="utf-8")
            if os.name != "nt":
                tmp.chmod(0o600)
            tmp.replace(self.file)
            if action == "enable":
                self.resume()
            return self.snapshot()
