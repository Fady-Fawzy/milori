<p align="center"><img src="pictures/milori.png" width="420" alt="Milori"></p>

<h3 align="center">The part of the book you write yourself.</h3>

<p align="center">A PDF reader for Windows that you write on by hand. Free and open source.</p>

<p align="center"><a href="https://github.com/Fady-Fawzy/milori/releases/latest/download/Milori-Setup.exe"><b>Download for Windows</b></a></p>

<p align="center"><img src="pictures/opening.gif" width="31%" alt="The opening of Milori: a pen stroke becomes a book"> &nbsp; <img src="pictures/write.png" width="31%" alt="A page about the heart with handwritten labels"> &nbsp; <img src="pictures/solve.png" width="31%" alt="A truss problem solved by hand on the page"></p>

- **Write on any PDF** with a pen or the mouse.
- **Open almost anything:** Word, PowerPoint, Excel, PNG, JPG, plain text. Write on all of them the same way.
- **Two or more files side by side**, with one toolbar for all of them.
- **An endless whiteboard** for every PDF, and as many of your own as you like.
- **Search all your PDFs at once**, even scanned pages, in English and Arabic.
- **Claude, Gemini or ChatGPT beside the page**, if you want them.
- **Your files and your ink stay on your computer.** No account, no cloud, no tracking.

## Install it

You need Windows 10 or 11, 64-bit. These are all the ways, the easiest first. You need only one.

### 1. The installer

1. Download [**Milori-Setup.exe**](https://github.com/Fady-Fawzy/milori/releases/latest/download/Milori-Setup.exe).
2. Open it and press Install. It does not ask for an administrator.

Windows may say **"Windows protected your PC"**. It says that about every program that is new and not signed with a paid certificate, and Milori is not signed yet. If you downloaded it from this page, press **More info**, then **Run anyway**. If you would rather check first, compare the file with `SHA256SUMS.txt` on the [release page](https://github.com/Fady-Fawzy/milori/releases/latest), or build it yourself (way 5).

### 2. The ZIP, without installing

1. Download [**Milori.zip**](https://github.com/Fady-Fawzy/milori/releases/latest/download/Milori.zip).
2. Right-click it, choose **Extract All**, and open **Milori.exe** in the new folder.

### 3. One line in PowerShell

Open PowerShell and paste this. It downloads the installer, checks it against `SHA256SUMS.txt`, and runs it.

```powershell
irm https://raw.githubusercontent.com/Fady-Fawzy/milori/main/setup/get.ps1 | iex
```

### 4. Scoop

If you use [Scoop](https://scoop.sh):

```powershell
scoop bucket add milori https://github.com/Fady-Fawzy/milori
scoop install milori/milori
```

### 5. Build it yourself

You need [Git](https://git-scm.com) and the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```powershell
git clone https://github.com/Fady-Fawzy/milori
cd milori
dotnet run --project app -c Release
```

To make the ZIP and the installer as well, install [Inno Setup 6](https://jrsoftware.org/isinfo.php) and run `powershell -ExecutionPolicy Bypass -File build.ps1`. Everything lands in the folder `out`.

## What it opens

| Kind | Files |
| --- | --- |
| PDF | `.pdf`, scanned ones too |
| Word | `.docx` `.docm` `.dotx` |
| PowerPoint | `.pptx` `.pptm` `.ppsx` |
| Excel | `.xlsx` `.xlsm` |
| Pictures | `.png` `.jpg` `.jpeg` `.webp` `.gif` `.bmp` `.avif` |
| Text | `.txt` `.md` `.csv` |

They are shown as pages that you can write on. The file itself is not changed, and you can save the result as a PDF with your writing in it. The old `.doc`, `.ppt` and `.xls` do not open: save them in the new form first.

## Good to know

- **Update:** run the newer installer over the old one. Your notes stay.
- **Your notes** are in `%LOCALAPPDATA%\Milori`, with copies in `Backups`. Uninstalling does not delete them.
- **Uninstall:** Windows Settings, Apps, Milori.
- **It does not open?** It needs [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft. Windows 11 has it already.
- **The assistant** opens the company's own website with your own login. What you type there goes to that company. Milori itself sends nothing.

## Change it

Ideas, bug reports and code are all welcome.

- **An idea or a bug:** open an [issue](https://github.com/Fady-Fawzy/milori/issues).
- **Code:** fork the repository, make your change, and send a pull request. Small ones are easiest to accept.

| Folder | What is in it |
| --- | --- |
| `app` | The Windows part: C# and WPF. Windows, tabs, split screen, files, copies of notes |
| `app/web` | The reader: plain JavaScript without a build step. Pages, pens, whiteboard, search |
| `app/tests` | Tests that open the real application out of sight |
| `setup` | The installer |

To run the tests you also need [Node.js](https://nodejs.org) 22 or newer:

```powershell
dotnet publish app -c Release -o app/dist
node app/tests/all.mjs
```

## Who made it

Milori is made by **Fady Fawzy**. Questions and ideas are welcome: [fady.fawzy2006@gmail.com](mailto:fady.fawzy2006@gmail.com). For bugs, an [issue](https://github.com/Fady-Fawzy/milori/issues) is better, because others can see the answer too.

## Licence

Copyright © 2026-2027 Fady Fawzy.

[GPL-3.0](LICENSE): use it, change it and share it. If you share a changed version, share its source too. The parts made by others are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
