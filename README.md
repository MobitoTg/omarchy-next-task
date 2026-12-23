# Next Task

Keeps your most important task on the Omarchy bar until it's done.

![The bar shows the task to do next. Under it, the open panel with that task, a button to hold to complete it, and Not now, Edit and Add task.](preview.png)

## Install

```sh
omarchy plugin add https://github.com/MobitoTg/omarchy-next-task.git --enable
```

It needs only `python3`, which Omarchy already has.

## How it works

1. Click the icon on the bar and add a task: its name, how important it is, and how difficult.
2. The task to do next stays on the bar. Higher importance comes first, then lower difficulty.
3. When it's done, hold the button for 0.6 seconds. The next task takes its place.

![An empty bar. A task is added and rated, and its name appears on the bar. A second task is added. The first is completed, and the second takes its place on the bar.](demo.gif)

**Not now** puts a task off until after the next one. **Add several** takes a whole list at once, typed or
pasted. A deleted task can be brought back for five seconds.

## On the bar

| | |
| --- | --- |
| Left click | Open or close the panel. When only unrated tasks are left, it opens on rating them. |
| Right click | Add a task |
| Middle click | Hide or show the task name, for sharing your screen |

## A shortcut for adding a task

The plugin sets no shortcut of its own. To add one, put this in your Hyprland bindings:

```lua
o.bind("SUPER + ALT + A", "Next Task quick add", { ipc = "mbito.next-task.capture" })
```

It opens on the monitor in use, and works while the widget is on the bar. The other commands are
`mbito.next-task.dump`, for adding several, `mbito.next-task.open`, `.close`, `.toggle`, and `.reload`,
which reads the task file again.

## Settings

In the widget's entry in `~/.config/omarchy/shell.json`:

| | |
| --- | --- |
| `showName` | `false` shows only the icon. Middle click changes this. |
| `maxChars` | How many characters of the name the bar shows, 16 to 60. 32 unless you change it. |

## Privacy

- Your tasks stay on this computer. The plugin makes no network connections, and sends no
  notifications.
- It copies nothing to the clipboard by itself, and never writes a task's name to a log.
- The name of the next task is on the bar, so it is in screenshots and shared screens. Middle click the
  widget to hide it, or set `showName` to `false`.
- The shortcut commands can open and close the panel. They take no text, and
  can't add, change or read out a task.

## All the keys

<details>
<summary>Show every key</summary>

| In the panel | |
| --- | --- |
| Hold `Enter` or `Space` | Complete the task |
| `N` | Not now |
| `E` | Edit |
| `A` | Add task |
| `S` | Add several |
| `R` | Rate the tasks that are waiting |
| `Delete` | Delete the task |
| `Ctrl+Z` | Undo the delete |
| `Esc` | Close |

| While adding or editing | |
| --- | --- |
| `Enter` | Next, or Save when editing |
| `1` `2` `3` | High, medium, low |
| `Alt+Left` or `Backspace` | Back, from the second and third steps |
| `Alt+Right` | Change the ratings, when editing |
| `Esc` | Drop it and go back |

| While adding several | |
| --- | --- |
| `Enter` | Add the line |
| `Ctrl+Enter` | Next: rate them |
| `Up` `Down` | Pick a row |
| `F2`, or click a row | Change it. Leaving it empty deletes it. |
| `Delete` | Delete the picked row |
| `Ctrl+Z` | Undo the delete |
| `Esc` | Back, keeping every row |

| While rating | |
| --- | --- |
| `1` `2` `3` | High, medium, low |
| `Ctrl+Z`, `Backspace` or `Alt+Left` | Undo the last answer |
| `Esc` | Finish later. Ratings already given are kept. |

</details>

Up to 100 tasks can wait to be rated, and there can be 1,000 in all.

In a language written from right to left, the panel is mirrored: `Alt+Right` goes back, and `Alt+Left`
changes the ratings. On a keyboard layout without Latin letters the letter keys do nothing. `Enter`,
the arrows, the numbers and the mouse still work. The plugin is in English only for now.

A half-typed task is kept only in memory, for as long as the panel is open. Closing the panel drops it,
and so does clicking outside it, which closes it.

## Your tasks

Tasks are kept on this computer, readable only by you, in
`~/.local/share/mbito.next-task/tasks.json`. If `XDG_DATA_HOME` is set, the folder is there instead.

If that file is ever damaged, a copy is kept beside it as `tasks.json.bad-<time>-<letters>` before
anything is replaced. The newest five copies are kept, up to 5 MB in all.

A task file over 1 MB is not opened. Trim it, or move it away, and choose Try again.

If you change the file yourself, run `omarchy-shell mbito.next-task reload` straight after. Otherwise
the next change you make in the panel replaces yours.

## Removing it

```sh
omarchy plugin remove mbito.next-task
```

This leaves your tasks where they are. What can stay behind:

- `~/.local/share/mbito.next-task`, with your tasks, any copies of damaged files, and, if the computer
  stopped in the middle of saving, a hidden file ending in `.tmp`. All of them can hold your task names.
  Delete the folder to delete them.
- An entry naming the plugin in `~/.config/omarchy/shell.json`.
- If you copied the plugin in by hand instead of adding it, Omarchy keeps that copy in
  `~/.config/omarchy/plugins`, in a hidden folder starting with `.mbito.next-task.bak`. It has no tasks
  in it.
- The shortcut, if you added one.

## License

MIT. See [LICENSE](LICENSE).
