"""Tests for helper/next-task-store. Every test uses its own temp directory (and a temp
XDG_DATA_HOME), never the real ~/.local/share/mbito.next-task."""
import importlib.machinery
import importlib.util
import json
import os
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HELPER = Path(__file__).resolve().parent.parent / "helper" / "next-task-store"
CAP = 1 << 20


def load_module():
    loader = importlib.machinery.SourceFileLoader("next_task_store", str(HELPER))
    spec = importlib.util.spec_from_loader("next_task_store", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


def doc(n=0, **extra):
    d = {"schemaVersion": 1, "rev": 0, "projects": [], "activeProjectId": None,
         "tasks": [{"id": "t%d" % i, "name": "task %d" % i} for i in range(n)]}
    d.update(extra)
    return d


def padded(target):
    """A valid JSON document of exactly `target` bytes."""
    base = json.dumps({"schemaVersion": 1, "pad": ""}).encode()
    return json.dumps({"schemaVersion": 1, "pad": "x" * (target - len(base))}).encode()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="as-test-")
        self.dir = os.path.join(self.tmp, "data")
        os.mkdir(self.dir, 0o700)
        self.file = os.path.join(self.dir, "tasks.json")
        self.env = dict(os.environ, XDG_DATA_HOME=os.path.join(self.tmp, "xdg"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_helper(self, *args, stdin=b"", timeout=15, env=None):
        p = subprocess.run([sys.executable, str(HELPER), *args], input=stdin, capture_output=True,
                           timeout=timeout, env=env or self.env)
        out = json.loads(p.stdout.decode()) if p.stdout else None
        return p.returncode, out, p

    def read(self, *extra):
        return self.run_helper("read", "--dir", self.dir, *extra)

    def write(self, data, *extra, **kw):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        return self.run_helper("write", "--dir", self.dir, *extra, stdin=data, **kw)

    def backup(self):
        return self.run_helper("backup", "--dir", self.dir)

    def put(self, data):
        with open(self.file, "wb") as f:
            f.write(data if isinstance(data, bytes) else json.dumps(data).encode())

    def names(self):
        return sorted(os.listdir(self.dir))


class ReadTests(Base):
    def test_missing_file_and_missing_dir(self):
        rc, out, _ = self.read()
        self.assertEqual((rc, out), (0, {"ok": True, "missing": True}))
        rc, out, _ = self.run_helper("read", "--dir", os.path.join(self.tmp, "nope"))
        self.assertEqual((rc, out), (0, {"ok": True, "missing": True}))
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "nope")), "read must not create the dir")

    def test_empty_file_is_returned_as_empty_text(self):
        self.put(b"")
        rc, out, _ = self.read()
        self.assertEqual((rc, out), (0, {"ok": True, "text": ""}))

    def test_roundtrip_text(self):
        self.put(doc(3))
        rc, out, _ = self.read()
        self.assertEqual(json.loads(out["text"]), doc(3))

    def test_exactly_cap_ok_and_cap_plus_one_too_big(self):
        self.put(b" " * CAP)
        rc, out, _ = self.read()
        self.assertEqual(rc, 0)
        self.assertEqual(len(out["text"]), CAP)
        self.put(b" " * (CAP + 1))
        rc, out, _ = self.read()
        self.assertEqual((rc, out["error"]), (1, "too-big"))

    def test_invalid_utf8(self):
        self.put(b'{"a":"\xff\xfe"}')
        rc, out, _ = self.read()
        self.assertEqual((rc, out["error"]), (1, "bad-encoding"))

    def test_envelope_over_stdout_cap_is_refused(self):
        # 1 MiB of control characters escapes to 6 bytes each, far past the stdout cap
        self.put(b"\x01" * CAP)
        rc, out, p = self.read()
        self.assertEqual((rc, out["error"]), (1, "too-big"))
        self.assertLessEqual(len(p.stdout), 3 * CAP + 4096)

    def test_whatever_can_be_written_can_be_read_again(self):
        # the worst growth for each kind of character: 2x for a quote, 3x for two and four byte ones
        for char in ("x", '\\"', "\u00e9", "\u6f22", "\U0001f600"):
            body = '{"schemaVersion":1,"x":"%s"}'
            text = body % (char * ((CAP - len(body)) // len(char.encode())))
            rc, _, _ = self.write(text.encode())
            self.assertEqual(rc, 0, char)
            rc, out, p = self.read()
            self.assertEqual((rc, out.get("text")), (0, text), char)
            self.assertTrue(p.stdout.isascii(), char)

    def test_symlink_at_path_is_refused(self):
        target = os.path.join(self.tmp, "secret")
        Path(target).write_text("do not read")
        os.symlink(target, self.file)
        rc, out, _ = self.read()
        self.assertEqual((rc, out["error"]), (1, "symlink"))
        self.assertNotIn("do not read", json.dumps(out))

    def test_dangling_symlink_is_refused(self):
        os.symlink(os.path.join(self.tmp, "gone"), self.file)
        rc, out, _ = self.read()
        self.assertEqual(out["error"], "symlink")

    def test_fifo_returns_within_deadline(self):
        os.mkfifo(self.file)
        t0 = time.time()
        rc, out, _ = self.read("--deadline", "2")
        self.assertLess(time.time() - t0, 3.5)
        self.assertEqual((rc, out["error"]), (1, "not-regular"))

    def test_directory_at_path_is_not_regular(self):
        os.mkdir(self.file)
        rc, out, _ = self.read()
        self.assertEqual(out["error"], "not-regular")

    def test_parent_dir_symlink_is_refused(self):
        link = os.path.join(self.tmp, "link")
        os.symlink(self.dir, link)
        self.put(doc())
        rc, out, _ = self.run_helper("read", "--dir", link)
        self.assertEqual((rc, out["error"]), (1, "bad-dir"))
        rc, out, _ = self.run_helper("write", "--dir", link, stdin=json.dumps(doc()).encode())
        self.assertEqual(out["error"], "bad-dir")

    def test_group_writable_dir_is_refused(self):
        os.chmod(self.dir, 0o770)
        rc, out, _ = self.read()
        self.assertEqual((rc, out["error"]), (1, "bad-dir"))

    def test_file_growing_while_read_never_exceeds_cap(self):
        mod = load_module()
        self.put(b" " * (CAP - 10))
        stop = threading.Event()

        def grow():
            with open(self.file, "ab") as f:
                while not stop.is_set():
                    f.write(b" " * 4096)
                    f.flush()

        th = threading.Thread(target=grow)
        th.start()
        try:
            for _ in range(20):
                env = mod.run(["read", "--dir", self.dir])
                if env["ok"]:
                    self.assertLessEqual(len(env["text"]), CAP)
                else:
                    self.assertEqual(env["error"], "too-big")
        finally:
            stop.set()
            th.join()

    def test_default_dir_comes_from_xdg_data_home(self):
        d = os.path.join(self.tmp, "xdg", "mbito.next-task")
        os.makedirs(d, mode=0o700)
        Path(d, "tasks.json").write_text(json.dumps(doc()))
        rc, out, _ = self.run_helper("read")
        self.assertEqual(rc, 0)
        self.assertIn("text", out)

    def test_usage_errors(self):
        for args in (["bogus"], [], ["read", "--nope"], ["read", "--dir"], ["read", "--deadline", "abc"],
                     ["read", "--deadline", "0"], ["read", "--replace-bad"]):
            rc, out, _ = self.run_helper(*args)
            self.assertEqual((rc, out["error"]), (1, "usage"), args)


class WriteTests(Base):
    def test_write_creates_dir_0700_and_file_0600(self):
        d = os.path.join(self.tmp, "xdg2", "deep", "mbito.next-task")
        rc, out, _ = self.run_helper("write", "--dir", d, stdin=json.dumps(doc(2)).encode())
        self.assertEqual((rc, out), (0, {"ok": True}))
        self.assertEqual(stat.S_IMODE(os.stat(d).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.join(d, "tasks.json")).st_mode), 0o600)

    def test_write_default_dir_under_xdg(self):
        rc, out, _ = self.run_helper("write", stdin=json.dumps(doc()).encode())
        self.assertEqual(rc, 0)
        self.assertTrue(os.path.isfile(os.path.join(self.tmp, "xdg", "mbito.next-task", "tasks.json")))

    def test_write_then_read_roundtrip_and_no_temp_left(self):
        self.write(doc(5))
        self.write(doc(7))
        self.assertEqual(json.loads(self.read()[1]["text"]), doc(7))
        self.assertEqual(self.names(), ["tasks.json"])

    def test_idempotent_same_write_twice(self):
        for _ in range(2):
            self.assertEqual(self.write(doc(1))[0], 0)
        self.assertEqual(self.names(), ["tasks.json"])

    def test_document_validation(self):
        bad = [b"", b"not json", b"[]", b"null", b'"s"', b"{}", b'{"schemaVersion":0}',
               b'{"schemaVersion":"1"}', b'{"schemaVersion":1.5}', b'{"schemaVersion":true}',
               b'{"schemaVersion":NaN}', b"\xff\xfe", b"[" * 100000]
        for b in bad:
            rc, out, _ = self.write(b)
            self.assertEqual((rc, out["error"]), (1, "bad-document"), b[:30])
        self.assertEqual(self.names(), [], "nothing may be created for a bad document")

    def test_newer_document_is_not_written(self):
        rc, out, _ = self.write({"schemaVersion": 2})
        self.assertEqual(out["error"], "bad-document")

    def test_stdin_over_cap(self):
        rc, out, _ = self.write(padded(CAP + 1))
        self.assertEqual((rc, out["error"]), (1, "too-big"))
        self.assertEqual(self.names(), [])

    def test_stdin_exactly_cap(self):
        rc, out, _ = self.write(padded(CAP))
        self.assertEqual((rc, out), (0, {"ok": True}))
        self.assertEqual(os.path.getsize(self.file), CAP)

    def test_stdin_never_closed_times_out(self):
        p = subprocess.Popen([sys.executable, str(HELPER), "write", "--dir", self.dir, "--deadline", "1"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
        t0 = time.time()
        try:
            out = p.stdout.read()
            p.wait(timeout=5)
        finally:
            p.stdin.close()
            p.stdout.close()
            if p.poll() is None:
                p.kill()
                p.wait()
        self.assertLess(time.time() - t0, 3)
        self.assertEqual(json.loads(out)["error"], "timeout")
        self.assertEqual(p.returncode, 1)
        self.assertEqual(self.names(), [])

    def test_deadline_is_clamped_to_three_seconds(self):
        p = subprocess.Popen([sys.executable, str(HELPER), "write", "--dir", self.dir, "--deadline", "999"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
        t0 = time.time()
        try:
            out = p.stdout.read()
            p.wait(timeout=6)
        finally:
            p.stdin.close()
            p.stdout.close()
            if p.poll() is None:
                p.kill()
                p.wait()
        self.assertLess(time.time() - t0, 4.5)
        self.assertEqual(json.loads(out)["error"], "timeout")

    def test_symlink_at_path_is_replaced_target_untouched(self):
        target = os.path.join(self.tmp, "victim")
        Path(target).write_text("precious")
        os.symlink(target, self.file)
        rc, out, _ = self.write(doc(1))
        self.assertEqual(rc, 0)
        self.assertEqual(Path(target).read_text(), "precious")
        self.assertFalse(os.path.islink(self.file))
        self.assertEqual(json.loads(Path(self.file).read_text()), doc(1))

    def test_dir_not_owner_only_is_refused(self):
        os.chmod(self.dir, 0o777)
        rc, out, _ = self.write(doc())
        self.assertEqual(out["error"], "bad-dir")

    def test_stale_temp_files_swept_fresh_ones_kept(self):
        old = os.path.join(self.dir, ".tasks.json.1.deadbeef.tmp")
        new = os.path.join(self.dir, ".tasks.json.2.cafebabe.tmp")
        other = os.path.join(self.dir, "notes.txt")
        for p in (old, new, other):
            Path(p).write_text("x")
        t = time.time() - 120
        os.utime(old, (t, t))
        os.utime(other, (t, t))
        self.write(doc())
        self.assertEqual(self.names(), [".tasks.json.2.cafebabe.tmp", "notes.txt", "tasks.json"])

    # --- a bad file is never overwritten automatically

    def test_unparseable_file_not_overwritten(self):
        for junk in (b"{ truncated", b"", b"[1,2]", b'{"schemaVersion":"x"}', b"\xff\xfe\x00"):
            self.put(junk)
            rc, out, _ = self.write(doc(1))
            self.assertEqual((rc, out["error"], out.get("reason")), (1, "refuse-overwrite", "unreadable"), junk)
            self.assertEqual(Path(self.file).read_bytes(), junk)
            self.assertEqual(self.names(), ["tasks.json"])

    def test_unparseable_file_replaced_only_with_replace_bad(self):
        self.put(b"{ truncated")
        rc, out, _ = self.write(doc(2), "--replace-bad")
        self.assertEqual((rc, out), (0, {"ok": True}))
        self.assertEqual(json.loads(Path(self.file).read_text()), doc(2))

    def test_newer_file_never_overwritten_even_with_replace_bad(self):
        newer = json.dumps({"schemaVersion": 2, "future": ["x"]}).encode()
        self.put(newer)
        for extra in ((), ("--replace-bad",)):
            rc, out, _ = self.write(doc(1), *extra)
            self.assertEqual((rc, out["error"], out.get("reason")), (1, "refuse-overwrite", "newer"))
            self.assertEqual(Path(self.file).read_bytes(), newer)

    def test_oversize_existing_file_is_never_destroyed(self):
        self.put(b" " * (CAP + 5))
        for extra in ((), ("--replace-bad",)):
            rc, out, _ = self.write(doc(), *extra)
            self.assertEqual((rc, out["error"]), (1, "refuse-overwrite"))
        self.assertEqual(os.path.getsize(self.file), CAP + 5)

    def test_fifo_at_path_does_not_hang_write(self):
        os.mkfifo(self.file)
        t0 = time.time()
        rc, out, _ = self.write(doc(), "--deadline", "2")
        self.assertLess(time.time() - t0, 3.5)
        self.assertFalse(out["ok"])

    def test_valid_existing_file_is_replaced(self):
        self.put(doc(1))
        self.assertEqual(self.write(doc(2))[0], 0)
        self.assertEqual(len(json.loads(Path(self.file).read_text())["tasks"]), 2)

    # --- interrupted writes: the old file must survive intact

    def test_sigkill_before_rename_leaves_old_file_intact(self):
        old = json.dumps(doc(1)).encode()
        self.put(old)
        driver = (
            "import importlib.machinery, os, signal, sys\n"
            "m = importlib.machinery.SourceFileLoader('a', %r).load_module()\n"
            "orig = os.rename\n"
            "def boom(*a, **k):\n"
            "    os.kill(os.getpid(), signal.SIGKILL)\n"
            "os.rename = boom\n"
            "sys.exit(m.main(['write', '--dir', %r]))\n" % (str(HELPER), self.dir))
        p = subprocess.run([sys.executable, "-c", driver], input=json.dumps(doc(9)).encode(),
                           capture_output=True, env=self.env, timeout=15)
        self.assertEqual(p.returncode, -signal.SIGKILL)
        self.assertEqual(Path(self.file).read_bytes(), old)
        leftovers = [n for n in self.names() if n != "tasks.json"]
        self.assertEqual(len(leftovers), 1)               # the dead process's temp file
        # the next write works, and the leftover is swept once it is old enough
        t = time.time() - 120
        os.utime(os.path.join(self.dir, leftovers[0]), (t, t))
        self.assertEqual(self.write(doc(2))[0], 0)
        self.assertEqual(self.names(), ["tasks.json"])

    def test_sigkill_mid_write_leaves_old_file_intact(self):
        old = json.dumps(doc(1)).encode()
        self.put(old)
        driver = (
            "import importlib.machinery, os, signal, sys\n"
            "m = importlib.machinery.SourceFileLoader('a', %r).load_module()\n"
            "w = os.write\n"
            "def half(fd, b):\n"
            "    n = w(fd, bytes(b[:len(b)//2]))\n"
            "    os.kill(os.getpid(), signal.SIGKILL)\n"
            "os.write = half\n"
            "sys.exit(m.main(['write', '--dir', %r]))\n" % (str(HELPER), self.dir))
        p = subprocess.run([sys.executable, "-c", driver], input=json.dumps(doc(50)).encode(),
                           capture_output=True, env=self.env, timeout=15)
        self.assertEqual(p.returncode, -signal.SIGKILL)
        self.assertEqual(Path(self.file).read_bytes(), old)
        self.assertEqual(json.loads(self.read()[1]["text"]), doc(1))

    def test_external_sigkill_of_running_helper(self):
        old = json.dumps(doc(1)).encode()
        self.put(old)
        p = subprocess.Popen([sys.executable, str(HELPER), "write", "--dir", self.dir, "--deadline", "3"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
        time.sleep(0.4)                                    # blocked reading stdin
        p.kill()
        p.wait()
        p.stdin.close()
        p.stdout.close()
        self.assertEqual(Path(self.file).read_bytes(), old)
        self.assertEqual(self.names(), ["tasks.json"])

    def test_failure_in_write_unlinks_temp_and_keeps_old(self):
        mod = load_module()
        old = json.dumps(doc(1)).encode()
        self.put(old)
        real_fsync = os.fsync
        calls = []

        def failing(fd):
            calls.append(fd)
            raise OSError(28, "No space left on device")

        os.fsync = failing
        try:
            sys_stdin = sys.stdin
            r, w = os.pipe()
            os.write(w, json.dumps(doc(3)).encode())
            os.close(w)
            saved = os.dup(0)
            os.dup2(r, 0)
            try:
                env = mod.run(["write", "--dir", self.dir])
            finally:
                os.dup2(saved, 0)
                os.close(saved)
                os.close(r)
        finally:
            os.fsync = real_fsync
        self.assertEqual((env["ok"], env["error"], env["reason"]), (False, "io", "ENOSPC"))
        self.assertEqual(Path(self.file).read_bytes(), old)
        self.assertEqual(self.names(), ["tasks.json"])

    def test_internal_error_reports_class_name_only(self):
        mod = load_module()

        def boom(*a):
            raise KeyError("secret task text")

        mod.op_read = boom
        env = mod.run(["read", "--dir", self.dir])
        self.assertEqual(env, {"ok": False, "error": "internal", "reason": "KeyError"})


class BackupTests(Base):
    def test_backup_of_missing_file_or_dir_does_nothing(self):
        self.assertEqual(self.backup()[1], {"ok": True, "backedUp": False})
        rc, out, _ = self.run_helper("backup", "--dir", os.path.join(self.tmp, "nope"))
        self.assertEqual(out, {"ok": True, "backedUp": False})

    def test_backup_copies_bytes_0600_original_stays(self):
        junk = b"{ broken \xff"
        self.put(junk)
        rc, out, _ = self.backup()
        self.assertTrue(out["backedUp"])
        p = os.path.join(self.dir, out["name"])
        self.assertRegex(out["name"], r"^tasks\.json\.bad-\d{8}T\d{6}-[0-9a-f]{4}$")
        self.assertEqual(Path(p).read_bytes(), junk)
        self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600)
        self.assertEqual(Path(self.file).read_bytes(), junk)

    def test_backup_never_collides(self):
        names = set()
        for i in range(4):
            self.put(b"{ %d" % i)
            names.add(self.backup()[1]["name"])
        self.assertEqual(len(names), 4)

    def test_identical_copy_is_not_made_twice(self):
        self.put(b"{ broken")
        first = self.backup()[1]["name"]
        for _ in range(6):
            self.assertEqual(self.backup()[1], {"ok": True, "backedUp": True, "name": first})
        self.assertEqual(self.names(), ["tasks.json", first])
        self.put(b"{ brokeN")                       # same size, other bytes
        self.assertNotEqual(self.backup()[1]["name"], first)
        self.assertEqual(len(self.names()), 3)

    def test_repeated_loads_keep_older_different_backups(self):
        old = ["tasks.json.bad-2020010%dT000000-aaaa" % (i + 1) for i in range(4)]
        for n in old:
            Path(self.dir, n).write_text(n)
        self.put(b"{ broken")
        for _ in range(6):
            self.backup()
        for n in old:
            self.assertIn(n, self.names())

    def test_identical_copy_must_be_a_real_backup_of_ours(self):
        junk = b"{ broken"
        self.put(junk)
        victim = os.path.join(self.tmp, "victim")
        Path(victim).write_bytes(junk)
        link = "tasks.json.bad-20200101T000000-aaaa"
        # The link's own size is made to match too, so only the no-follow open can refuse it.
        os.symlink("../" + "victim"[:5], os.path.join(self.dir, link))
        self.assertEqual(os.lstat(os.path.join(self.dir, link)).st_size, len(junk))
        os.rename(victim, os.path.join(self.tmp, "victi"))
        os.mkfifo(os.path.join(self.dir, "tasks.json.bad-20200102T000000-aaaa"))
        Path(self.dir, "tasks.json.bad-notes").write_bytes(junk)
        name = self.backup()[1]["name"]
        self.assertNotIn(name, (link, "tasks.json.bad-notes"))
        self.assertEqual(Path(self.dir, name).read_bytes(), junk)

    def test_backup_prunes_to_five_files(self):
        for i in range(8):
            Path(self.dir, "tasks.json.bad-2020010%dT000000-aaaa" % (i + 1)).write_text("old%d" % i)
        self.put(b"{")
        out = self.backup()[1]
        bad = sorted(n for n in self.names() if n.startswith("tasks.json.bad-"))
        self.assertEqual(len(bad), 5)
        self.assertIn(out["name"], bad)
        self.assertNotIn("tasks.json.bad-20200101T000000-aaaa", bad)    # oldest went first
        self.assertNotIn("tasks.json.bad-20200104T000000-aaaa", bad)

    def test_backup_prunes_to_five_mib(self):
        chunk = b"y" * (1 << 20)
        for i in range(4):
            Path(self.dir, "tasks.json.bad-2020010%dT000000-aaaa" % (i + 1)).write_bytes(chunk)
        self.put(padded(CAP))
        self.backup()
        self.put(padded(CAP - 1))
        out2 = self.backup()[1]
        bad = [n for n in self.names() if n.startswith("tasks.json.bad-")]
        total = sum(os.path.getsize(os.path.join(self.dir, n)) for n in bad)
        self.assertLessEqual(total, 5 << 20)
        self.assertIn(out2["name"], bad)
        self.assertNotIn("tasks.json.bad-20200101T000000-aaaa", bad)

    def test_prune_ignores_look_alikes_symlinks_and_directories(self):
        Path(self.dir, "tasks.json.bad-notes").write_text("mine")
        Path(self.dir, "tasks.json.bak").write_text("mine")
        os.mkdir(os.path.join(self.dir, "tasks.json.bad-20190101T000000-aaaa"))
        victim = os.path.join(self.tmp, "victim")
        Path(victim).write_text("keep")
        os.symlink(victim, os.path.join(self.dir, "tasks.json.bad-20190102T000000-aaaa"))
        for i in range(6):
            Path(self.dir, "tasks.json.bad-2020010%dT000000-aaaa" % (i + 1)).write_text("o")
        self.put(b"{")
        self.backup()
        n = self.names()
        for keep in ("tasks.json.bad-notes", "tasks.json.bak", "tasks.json.bad-20190101T000000-aaaa",
                     "tasks.json.bad-20190102T000000-aaaa"):
            self.assertIn(keep, n)
        self.assertEqual(Path(victim).read_text(), "keep")

    def test_backup_refuses_symlink_and_oversize(self):
        victim = os.path.join(self.tmp, "victim")
        Path(victim).write_text("secret")
        os.symlink(victim, self.file)
        self.assertEqual(self.backup()[1]["error"], "symlink")
        os.unlink(self.file)
        self.put(b" " * (CAP + 1))
        self.assertEqual(self.backup()[1]["error"], "too-big")
        self.assertEqual([n for n in self.names() if n != "tasks.json"], [])


class SourceTests(unittest.TestCase):
    def test_no_shell_and_no_network_imports(self):
        src = HELPER.read_text()
        for bad in ("shell=True", "os.system", "import socket", "urllib", "http.client", "subprocess"):
            self.assertNotIn(bad, src)

    def test_schema_version_matches_model_js(self):
        js = (HELPER.parent.parent / "Model.js").read_text()
        import re
        m = re.search(r"SCHEMA_VERSION\s*=\s*(\d+)", js)
        self.assertIsNotNone(m)
        self.assertEqual(int(m.group(1)), load_module().SCHEMA_VERSION)


if __name__ == "__main__":
    unittest.main()
