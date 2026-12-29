import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from research_desk import state


class StateTests(unittest.TestCase):
    def test_blank_workspace_has_one_empty_generic_project(self):
        value = state.blank()
        self.assertEqual(value["version"], 3)
        self.assertEqual(set(value["projects"]), {"main"})
        project = value["projects"]["main"]
        self.assertFalse(project["tasks"] or project["notes"] or project["draft"] or project["references"])
        self.assertEqual(project["stage"], "研究设计")

    def test_first_read_is_virtual_and_stale_save_cannot_overwrite(self):
        with tempfile.TemporaryDirectory() as root:
            store = state.Store(root)
            original = store.read()
            changed = store.read()
            self.assertFalse(store.file.exists())
            changed["projects"]["main"]["draft"]["1"] = "研究正文"
            store.save(changed)
            with self.assertRaises(state.Conflict):
                store.save(original)
            self.assertEqual(state.Store(root).read()["projects"]["main"]["draft"]["1"], "研究正文")
            self.assertEqual(json.loads(store.backups()[0].read_bytes()), original)

    def test_invalid_projects_and_records_are_rejected(self):
        for mutate in (
            lambda value: value.update(revision=-1),
            lambda value: value.update(unknown=True),
            lambda value: value["projects"]["main"].update(stage=1),
            lambda value: value["projects"]["main"].update(notes=[None]),
            lambda value: value["projects"]["main"]["draft"].update({"12": "invalid"}),
        ):
            value = state.blank()
            mutate(value)
            with self.assertRaises(ValueError):
                state.validate(value)
        value = state.blank()
        value["projects"]["bad id"] = value["projects"]["main"]
        with self.assertRaises(ValueError):
            state.validate(value)

    def test_data_directory_honours_explicit_environment(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {"RESEARCH_DESK_HOME": root}):
            self.assertEqual(state.data_dir(), Path(root).resolve())


if __name__ == "__main__":
    unittest.main()
