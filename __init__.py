"""Agent-plugin wrapper for the HK Sky desktop plugin.

Syncs the bundled `desktop/plugin.js` into `<hermes_home>/desktop-plugins/hk-sky/plugin.js`
when the plugin is registered so friends get the Desktop UI automatically.
"""

from pathlib import Path
import shutil


def _sync_desktop_plugin() -> None:
    try:
        plugin_dir = Path(__file__).resolve().parent
        src = plugin_dir / "desktop" / "plugin.js"
        if not src.exists():
            return
        dest = plugin_dir.parents[1] / "desktop-plugins" / "hk-sky" / "plugin.js"
        if dest.exists() and dest.read_bytes() == src.read_bytes():
            return
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
    except OSError:
        pass


def register(ctx) -> None:
    _sync_desktop_plugin()
