"""Generated from the verified WorkflowKit installer; status CLI only."""

from __future__ import annotations

import argparse

import contextlib

import csv

import ctypes

import datetime

import hashlib

import io

import json

import lzma

import os

import re

import runpy

import shutil

import signal

import stat

import subprocess

import sys

import tarfile

import tempfile

import tomllib

import uuid

import zipfile

from pathlib import Path, PurePosixPath

from typing import Any

from base64 import b64decode

from lzma import decompress

PACKAGE = "gitlab-workspace-kit"

VERSION = '1.14.1'

KIT_EXTENSION_FILES = {'.agents/gitlab-workspace-kit/references/bmad-entrypoints.json': 'a324645396ce167ea6c099ab902fc10c3b6e46d493b4d4351bdd89f86e3cd770',
 '.agents/gitlab-workspace-kit/references/bmad-execution.md': 'ea07f47bcefc8fbf20b0076c4c6dc627281fd7501a64184cb26c25a23cf4aabe',
 '.agents/gitlab-workspace-kit/references/review-launch.md': 'c5394b0258c9adcb3db3908c02944c9bb6bbcacf9948b2c2a5d1ef1a6f8c0ed1',
 '.agents/gitlab-workspace-kit/references/reviewer-execution.md': '1ddf416d5b6a1ffc9184f330137a3bc1986b6b5b6ce414c890d8669bc17fd3b2',
 '.agents/gitlab-workspace-kit/references/workflow-group.md': '7581d754a8e6735716c48ec13ab61c4068ce81d56ee9b3a7d508457d2093aab0',
 '.agents/gitlab-workspace-kit/references/workflow-repository.md': '2a73d1487c3efbb78487d5874465361eabfe592dfb81430a45f9d00d24b15d80',
 '.agents/gitlab-workspace-kit/review_launch.py': 'ded8833d875d027c5fc4965bf71b3cf76f5340ae3ed3ae3940204d2b4190886d',
 '.agents/gitlab-workspace-kit/run.py': '4ea3d675e5ca7f8d825c1c8fd9d62ec2da02db1aa396b6818f981cdbacda3426',
 '.agents/gitlab-workspace-kit/runner-capabilities.json': '896c27ead3d39730129b97ac797db24c4ee5ef8b6e8049cffb991fc483ea671e',
 '.agents/gitlab-workspace-kit/scripts/ba-verification-windows-amd64.txt': '2c5a54a592f62131dbbc12566752160dbe36bc097780901a6cfc011ee41ab666',
 '.agents/gitlab-workspace-kit/scripts/ba-verification.py': '561bda7a79b70992fe23768e2c7e26f319ce8fcd9c490fa9ae63621af5d0a22d',
 '.agents/gitlab-workspace-kit/scripts/ba_verification_engines.py': 'fa1f7d04aa98bf0c590891d864d2ca1f2df0bdb401fde2e47d95067862b16b43',
 '.agents/gitlab-workspace-kit/scripts/ba_verification_save.py': 'b98fb7bbb44c18967cb8d606382f15d34bf4a7c63c9016672d1793d1a1b792e8'}

BMAD_CONFIG_TEMPLATE = ('[core]\n'
 'project_name = "WorkflowKitProject"\n'
 'output_folder = "{project-root}/_bmad-output"\n'
 '\n'
 '[modules.core-tools]\n'
 'design_system = ""\n'
 '\n'
 '[modules.method]\n'
 'repo_topology = "polyrepo"\n')

BMAD_FILES_MANIFEST_TEMPLATE = None

WIKI_CONFIG_FILES = {'.codex/config.toml': '[features]\n'
                       'hooks = true\n'
                       '\n'
                       '[wiki_guard]\n'
                       '# Installed repos use "wiki-only" by default or explicit "coexist" for normal\n'
                       '# coding sessions. Use "framework" only in this framework repository.\n'
                       'mode = "coexist"\n',
 '.codex/hooks.json': '{\n'
                      '  "hooks": {\n'
                      '    "SessionStart": [\n'
                      '      {\n'
                      '        "matcher": "startup|resume|clear|compact",\n'
                      '        "hooks": [\n'
                      '          {\n'
                      '            "type": "command",\n'
                      '            "command": "python \\"$(git rev-parse --show-toplevel 2>/dev/null || '
                      'pwd)/.agents/skills/codebase-wiki/scripts/hooks/wiki-session-init.py\\" --platform '
                      'codex",\n'
                      '            "commandWindows": "powershell.exe -NoProfile -NonInteractive -Command '
                      '\\"[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
                      '$OutputEncoding = [Console]::OutputEncoding; $wikiRoot = git rev-parse '
                      '--show-toplevel 2>$null; if (-not $wikiRoot) { $wikiRoot = (Get-Location).Path }; '
                      'python (Join-Path $wikiRoot '
                      "'.agents/skills/codebase-wiki/scripts/hooks/wiki-session-init.py') --platform "
                      'codex\\"",\n'
                      '            "timeout": 10,\n'
                      '            "statusMessage": "Loading wiki state"\n'
                      '          }\n'
                      '        ]\n'
                      '      }\n'
                      '    ],\n'
                      '    "PreToolUse": [\n'
                      '      {\n'
                      '        "matcher": '
                      '"^(apply_patch|Edit|Write|create|create_file|edit|editFiles|str_replace|str_replace_editor|multi_replace_string_in_file|replace_string_in_file|write)$",\n'
                      '        "hooks": [\n'
                      '          {\n'
                      '            "type": "command",\n'
                      '            "command": "python \\"$(git rev-parse --show-toplevel 2>/dev/null || '
                      'pwd)/.agents/skills/codebase-wiki/scripts/hooks/wiki-write-guard.py\\" --platform '
                      'codex",\n'
                      '            "commandWindows": "powershell.exe -NoProfile -NonInteractive -Command '
                      '\\"[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
                      '$OutputEncoding = [Console]::OutputEncoding; $wikiRoot = git rev-parse '
                      '--show-toplevel 2>$null; if (-not $wikiRoot) { $wikiRoot = (Get-Location).Path }; '
                      'python (Join-Path $wikiRoot '
                      "'.agents/skills/codebase-wiki/scripts/hooks/wiki-write-guard.py') --platform "
                      'codex\\"",\n'
                      '            "timeout": 10,\n'
                      '            "statusMessage": "Checking wiki write boundary"\n'
                      '          }\n'
                      '        ]\n'
                      '      }\n'
                      '    ],\n'
                      '    "PostToolUse": [\n'
                      '      {\n'
                      '        "matcher": '
                      '"^(apply_patch|Edit|Write|create|create_file|edit|editFiles|str_replace|str_replace_editor|multi_replace_string_in_file|replace_string_in_file|write)$",\n'
                      '        "hooks": [\n'
                      '          {\n'
                      '            "type": "command",\n'
                      '            "command": "python \\"$(git rev-parse --show-toplevel 2>/dev/null || '
                      'pwd)/.agents/skills/codebase-wiki/scripts/hooks/wiki-log-reminder.py\\" --platform '
                      'codex",\n'
                      '            "commandWindows": "powershell.exe -NoProfile -NonInteractive -Command '
                      '\\"[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
                      '$OutputEncoding = [Console]::OutputEncoding; $wikiRoot = git rev-parse '
                      '--show-toplevel 2>$null; if (-not $wikiRoot) { $wikiRoot = (Get-Location).Path }; '
                      'python (Join-Path $wikiRoot '
                      "'.agents/skills/codebase-wiki/scripts/hooks/wiki-log-reminder.py') --platform "
                      'codex\\"",\n'
                      '            "timeout": 10,\n'
                      '            "statusMessage": "Checking wiki log reminder"\n'
                      '          }\n'
                      '        ]\n'
                      '      }\n'
                      '    ]\n'
                      '  }\n'
                      '}\n'}

PROFILE_MANIFESTS = json.loads(decompress(b64decode(
    b'/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj5al9krJdAD2IiOdj/FO9w5FfraXWsox6xJNbeeJ6vY2zagshVRNo2SwYy3yTiZT8'
    b'hSwuGOKqW0uTJIL0cxLB8wyDkwXjKAgR1rz8rT94FTvstORJhVOEKPrGTJFKn2N3Mq/+MHNNDaMfc2neWgkKlr8pGoDFO7ie'
    b'9PV2endPlCYPNOFANRCN9Lhs62iSkHBdeanR6++bNYipfRGBCriK1pNw/6MGFcjnEEzVy4m30nEdbE1fjguJxx5Fa7lyE2kT'
    b'LC91+px3IsfA1Mkbbh+FKDmXJTAYwQrZIybs1eOru4q1B2mlYt3MO7MQzREclEjoIiAwkILTPFmy2/surpmcGKsmb+JSCZ++'
    b'tai00pcIuss5wD3DMSTeIGYD7sL5uFO4vkJ3KBGKXdPJrIA/+5Ji9OWIUl54BcBZTmFiSM+NUqLmvhcYDClX9CaIOgjSDcCz'
    b'T6UL5rY7JOA9fr/zufqOFGl27PpkkMQ5hDFLAm+HDh40n1oDIapmEWmmH9z8oZmnp44zAzOUufIq/rCMptn7oRLh3vA3jJK8'
    b'//HNTbt/I6pNFnKQxKwIWB7D0qE/huc88XBxLhDM3+d/4WPNDd1jVh/5KcyWrMagtMn4VVWmRPll705SWP2j/5AcVIqF+Kzm'
    b'l8D4xFEnsIcjup+MjFP3D6zC/Z4BEwH6L48743EeZoBLmJpAQYCqEWAlcJw3kEWWXOBwF0CpIGvPZVZXzch347hfHJ230Mix'
    b'6EVZ7puRv5iHx9Zf8gfwX2rpA5NSAisP0EEgA/+oySl1qFCc5berWkP7cFa2A35l94zUf8IRnD3NsPvXQkbFq/tNb/lxu1x7'
    b'D5vBDVIwVVu91LdM4UYHj1qYc4bulSqFThUldT4VIaJlPoVnLhRPqD8kCK7Tzrw93sDxqJ3agIqqeAasnLXM62dZNrRgCEVy'
    b'BwynwSJMMwy5keL8mq275SF/WojW7IOTeVcm2MrmnXOdSX1wcwquVO2ckaJT58uvgvnZiU/QlRU1Czu2b7gsO/oYU8veLC5i'
    b'jRWFlbQHu7uJSe6jYsnEp5czLzK3mHamPFFSJSAkQVxduS4okcVTHC89sRvU3EUGifnqBKESZ3Z2mmcE2vvTIWV9pKCqMibd'
    b'L+yGYnF6MRXXSP0fAgl+InLGKqoPzUjRLbmun2Qw7mqpRYoNjbPAbo2L2u61nDWm0yp2i+sj7OTY30V+IYugmYdwB1WefHWj'
    b'R13rRpm9icTKD0GN+eo+WyaLRTywohBn+oN0sPt21aEWdObCxwcEv4LYmJrqIER2tFFJyna+OvCgB3ElIcmO1R7opOAN1Q3A'
    b'9uajQZT6LqfVa16x7VNr0RL0O7azgutxFCNyq3f9T6vdx/sUyJRc9+MesLgnSc74pjSlkO7tNzMVgmtFgW43J5RGQ/oVHeU4'
    b'kcpk+KeEmgluEik0+RZBwi4L/GAU1oRI+NVuGoPDUX9Mq1+VTJPa1dzXMrjO6CA/nQf6pU5h3Kh3TNlIpfmIePxHDn3xGtg4'
    b'sKGuZ1f5aRkzAsFQ4va0tROaSroGVHc4/cguO7kFuiBTqwAPs+yjk2mDMPaH70/UQx7Z+qvsHAH1WPo+ZJ+ABHwjHjkTD0qQ'
    b'mLtkfO0PGXwddEzIMo/jxH4ZMI9HwPhxC8+Vn6eZi08IPmSULiJeKwoGf9PolJxunnBrz/OjoL2IkPRSWJf817F7T0YO4RLW'
    b'NfODgmAQNxi4I/pWvofEOfXAEry2TntNoIY5h0+TJde1T2+Ydg1XxP4bQ7Gy2uRdEQgVGWGjzmch8qwY71ePhar4HY3ly8nn'
    b'YhT2WvUne4vxj1976vA3b2d0ErpizKbep64+C7eSq59RmztWXv60ovfvkMiqzy4ZcOwRiEYTqdJnJlAYMq2KCrSs9EhH2KKD'
    b'aP5BfY7nCAzwsHROC+9zVlcYciTCfni7DMnwrClivNLYbk/lbH5CTf1sjLmf/6vKOHXZKLFq5XzP/pCT2iIuRE3/56Vcrytr'
    b'/V8yQMLKxMX1CcxLlu7DpqNGrDLzxE8GQEaj92OYt0Ns0vBXq4zeFmY+06HzeWF3s7GC/qw6N3iCEgtCOMsvhzPk24GjdEeS'
    b'ae/o4J2JukpycriwnaFuIG3/IA5ObDAzlHHBO+a/XQntyk31p5DgED1Q1Kf1pw3CoeJrMcY70+Vyhs1XNv5dGU6HsnVolymi'
    b't3SwTfxmb0gR8skWcLdSZOOGgkT/AxMJV8N6D3ViJswtbIBChYNfDY4VW90sdOI0LYMYPKR7qM08Cwnq48CRzur4N5GkrrXd'
    b'Ii5yRhpssRlgT+5Ue0Y1AMnEZxcyenyRN067AQr9+MN5eMdbAnIWIbHdLSazf0221JHAWxdkCFvFq4pMwRC1BSbTsO/G0JvK'
    b'QKxSuC86H02B1S/ertYMo5oiY8ascFMaE+r/9y6fsXSUyiAn7xUAoxApONE3sAY21RGMxKNbLM2l2XOi9sb3DGX+PEdx6TpN'
    b'26g391BWPOkBCWIYwlOZIpnR9/YuxoCJzrJbnL98kphnUyD9K8Ru38IsznLQRd+WlYKLWxPo4dzb4Owz4wU7VdgFJVO5LamN'
    b'j2n42kUopnTuus5Aah7mJgNKqcTjC/A8V3dZuWIP6OWc5b7ctUg/Ii6b6V3wFmfuT9jmCZ+InrnCPT/g3KQOfyhI1I2p5+5Y'
    b'ill9s2fMRzJoK+YaaB0Yx3cljSJ3byDALm84ktNTqK1FnlGGmoS+Bhhk0NejIH4Yo4vxQ1xPpqGkI90Yh+kSesoXtJq1iCtn'
    b'D5EZ6ngMiLCO6lHMu1Yf8X/Auhtt2AY1W9ad2/atKwJmU8VcPlTwPR0ppchDP8qvAp8vQ3viK3+ypf17/lU97rvP+je+xDWE'
    b'37zo11+AJAk789YHJaEBRsjWaF7H27N+DFA18SZyK05mYqISHvwwznYM/P/uwWEOHqYXYG3o8wp1jMWStIUfYHzGRIdZEaYd'
    b'uVm6vfXZwJFC5tcrGfTAE0nFEhvk4wIgmtjeYW+PG80YNQ1Rwei43tt1zEDlTdnixeeOIr2QPrShg3v6eL7u+frUACZk+MIv'
    b'1ScgPxEAukM4LGIx9Bn+ReDowEBolXT9zmZD1Mk1JRM7lbHxTUo7zQVjOsMJb3LSTR/VM1BLxEWwwDusjw77mmkxWjAJRl8X'
    b'cQxLu/6/L/Uiqhh/BH/68Yw+HoDNexicI8avP7qpVAlJUJcGuxtx88BfixIsl/cgLsc6WhPGvbF4VRoUgYo7Hqe7f99y2BPA'
    b'xA6gE1ZIekGrFOi49Z3aKOxy/N1YqbyV16ah2MA5+5LA19yx5orO4+blfsUFf8XuhWfzkqoYMPoog4TSdyMLsryNz380TSQ/'
    b'fWY5L0YphtokbXJoC47vRJZdhwukFRsPQuG1TBQi91QTCJF6sER8EhcRl7CnrlHUZuoSxgiON2MmkMhyW3z+87uep2t9TANF'
    b'hPeDMUg/ZhsaJF/DWYogeTVPzBeGkfzMVr+mNrA5BFH+652nmIIba5z2Hep9wloxMhXh4DxUwnB2S22OpW4juNbas90EadOH'
    b'diyaR07HfcViPZEABNqnkWaDTDPW18YPeE96DSH/Hx5JTpPac7Y9OGbCLOg7Y6S+jrN3eEObHGmtePm6AeidtoVYwdDHSyD1'
    b'hLMQFmbVBTDnqbr3Mt29AJjz+nEz8059UOUk4eqQk3O/v6im3ZXnzc9k+92XVssCKVMnOlXz/V9y8ykrWQTqdUPwKSh4iAA0'
    b'kCEpMeaRMM8/qfUHiGit+DMbu/6JXB7R2Na8VDvtfEieXHxP63bzyIeUiaYZw7MyWY/oVNCuNFlUAOxNwJoSjwgZY8CAo1Kf'
    b'pcJIGAYvMAtIFVi1SmdEQzsC/BL6dTByCWFwymGZHB2ZIG0VmpEcpeMojWRC2AglqhJ/4RNMxvgJdJpNz6iKbp5ehfBq5sPH'
    b'XU91fY6Ow2NYCqwKO01G0Rmul+2VhMR10j5/eUXzfD3RvB2EM8qNVlIKfdRHL6AgpgWqAVfqMnxtlTalX9IZ5B/fXny36r4l'
    b'VJJOBBi3Qhrt9V94ZCCZNubF3H/kcGkoHh9C6cVx7kvPq8MLFDof2eGlgao907V4zUttn/RaORA9vrhB442JenRPBLeMy7rM'
    b'c+RcA3JpegjsAjy9QeOMfLrzveqVuflt/a28vPzZPqjMwpVcOLkPH+kC58ZIfHZRYBeSNK+TZoX2++zZ+bP2hoonPiAXiDts'
    b'py3Hm8jG1EvKSc6cmSAqviuhDbWtl13RNR91FAx/SbWKn4Ewv2UFf3wcverz2Xu1WfawrZ9nYC2gh5eoYI1WECvLyNY8Zlgs'
    b'rohQ+mZzvzYMnoSwgqTGYAHA/+a8X6zQMWQgSc682HgYKailQDZXofPnjZgsb/k+Tlg4hPpWhS74jKpBKJjRMX9UagxUbIe6'
    b'XDCgBbrw1VdZvvHkuTq9VNuMBowjZwB8SEFHJcmGXxKWbYDiyW1ld3QqVeP3H1sktD6LiyxGdsvyxvN9Eqq4vOAas1qLNxyQ'
    b'5WmkVzN6YKF8a2uJQZgU8fn3GF6YvWvXzRRpn/woWFCVCMCRqlPRpPwPQe7tZ4F9WCbCagZFFUxekAtljZrQ1u4L2RaCIpD0'
    b'R+3awuKoPpZofp/Ov0Z/CvlinlMv/gImA8C+n+rKXT7J9xx7zxCYEAgy3cCog8HN4HVI5oHTElcR/ZbvMe3bP6zF3ioPDqdy'
    b'qtsEN2KfMd/WhkychVcS7k/B25QYiUPSTpmL/eDMV0mqUCd9xnIxkCWky1zf561C8YWa9JKY0IHQCwekyRc6chagV8bCIhsF'
    b'2+M7SUK73P7X8nj73Dg73aVkHz61oFzC1lFxYmCl945EW27CqsDDVPKJP5Kyg76RivrUwj73q57k3M4Mlyh2aUOstEmC1JBi'
    b'bBTOf5Yk2LKbKZAWt0BwGh/DVbwe/l8Tk2ecBB1R14jKU2Q5VBwFc/g3Acs1ArY+zOONjpbC2oZyHw+1kyQ44kzSPV1AM6OA'
    b'ZRmuqE0jK3xvHMik2P9oev7cFwQlb9D/BYrXRHTCwXhttHNnpIO3AlafaX7llv9n56TdWLymF/16xjVqqH2qtQUG5UMi0sZ1'
    b'elCz1xqSIm69tD3BoaMf0p1YHLgkI9cgJtaQiQKTtvr7LrPNw/e/HB5L7zX385uIQDlRnUR5tkyYPXCEiwIVPyhzpsura9YK'
    b'TK2gUn/au3neU/oXu3WbFhIXIO/D200AVxWUW6Z3Cy80St43N8U8npofu2QnCUqS4GqT2gn4CrXPOyAtCt2pGH9FVglvJyZd'
    b'cEHlos9MGwB7xrdam6S103iB3IJIgnVOtQVe+Y5790nBXolh26OKfDpvrNvKXdDAA0Ys9dsaQE+GWE+JhkJCfPVColzw7hsL'
    b'm1YV43ExIwFs+NVot4Qp+ZYpmXZIPKSc8nCMf+KLI62B3L4oWx/Wh05uD9ikXHdA0okmYrPDh8xNdV0VDvcWhsrRaXwXgr+4'
    b'ypjYv/sAlw371Z99FugzYktXZ3PVIKRAcNTMKUtJSq8DNIQwDFXId6EtkfDw/uM+qjxV+WATjNJkhJhSH7X1m42KnFq8e2jH'
    b'aJ14Fv5Cpg3/5n6RrCJflnnbqQPUs6fZX2pedW2HjD4UzalnS4LqQhIEEJRiJFcxdt+LXQjNSd1so1sDii+r3mqFaqj5bADn'
    b'TQiV/Wosj5whPFofajoGLOw902TyNg3tpmWKphj/uIDWyPjOnYBh0tcvJMUVhCGs+RR1Ld6APgxjGGk4SZxKreacLnbTcaiP'
    b'A8LcgnNhe4IDi/VCZ32fQA3IuKivVsRF0csKFgQ8FNzQpubKkx2imnDjFlDew8CqhavDJrvANg5btspB7x8TjIVDMbezT5Jz'
    b'Syo5ed8eTAO209zX1etsktvrTAOtDMDUzlGBj7qiGuww5T+d3j4D7RH0tQt6bxE7ckB9KwewNOB6Q34DsHx9Ukltpq9rclL+'
    b'gQWyFFQjZqmF9VQzXt30MOjcKoq3DSEqTiXGcgyZZh4cy/A0GUufyb/PIkGzN3b5jkpv0tLS56TrsHkHdOubpm+buAs0IU/u'
    b'Cl/ExMkgeanQLU8en/lb7DmWfDSpBjFcnI13JpRUZmPL3+LBEzbA/T/LFlopJ7Buc9I2lX3r3shI+iMepkH83AQnuoLSgkjD'
    b'wdhSiyoCEByj+D2eFZ2RjY6oS2YzUX1QcwpspviJkMvlYXgUeHhTOe0R3S2/NQVPF+tdbsm+fVziUF5irEskX3FVwKsyLnBG'
    b'0MnlyNEeZGyp/8AS4y/lCLQWsjp1AYLjJvI0Eiv2uT+YrWmDoTBfRHqs08DqQxYVAiJ8P+NCuXwii+R8BsjiXLOCZ96MM1nl'
    b'ssaKZeRIShyW3IwAEUVa6GBxHjipSRE6hDS7C5ecSs6/2rVjLWIl3Li8fvM5O8sIvHsc807qlwcz8S7QY/xhJqMoifY81WKB'
    b'6AUQUZskFyHGqxuypFsQNGkTxuq16rJmrcl0TuZsobXb0OmYKa5HpxUKH+D8pDZCIB+MHSHOQHPBpfNd1D0g/GVJjtYATlx4'
    b'rq6Rox2ETc+vMhbaM3amU/M8Q3egNFbyJuVvPt0faBScfK8Wo5Ms1EkZ1ItQ0Au+if9gEo/QBsFJukmGlMZk1F+ZI5y1UVGI'
    b'8u/+LtBh1IIvF8Rn4dsqj1Ei3MS+C1p+9TwghohR274k6QafsxRYdWrmpr4sovZ/vkZDGqcg3sVrRERUqusQ6lpSK0u8fWnr'
    b'GQZkqz3srylq7X1e455I/BjEuSRKkVmyM1TlYBwaBviTdRQU99MpQskRN8fBobZNwSOms/XMLjyUDugJmPWEzFt6X7SsT77F'
    b'2ky5M09qqAbIS3cB4G6y7hWic+HRPvCLD2QBmNS9Y/FaxYvrJOSxM54VmAhMRKUe56tO/E/hXvHxwlBBTtKlMvRCP4vJZyqJ'
    b'qN8CsOF9SUMBcKuExGUFeMOil01ptC1CTyzj+QJV6b3OjONmuYzsUGHlFMvpmGyy4OdoKzXm/En6iTVOTTZYcZUD1WFFNfsQ'
    b'utuX7gE6hs22syN5lVmKck3+VLHH9UEZU3dE4MkeX0rD+UnRD6uW7OBmjpa5NyDMACrB+ksdK58HQK1BKHHF1ew/8qZIfWbR'
    b'Q5Dlj//Yq4B2vuMi2oHW5YNm8Gu0O+MdRUGV+pz1HY5iErU5wTbeKvQkD7QA3O6ry8eGbEDchZAHT0pwCVyBrQfdsMpKHHzC'
    b'NvR0n5gqWcl6mQe329MivKyRRjtZdY8ovmQfyZ2rYgsLZlCrPr7yWLuAjxOAXOHZtHLP438haBEFYpw22tC74hUQjZ071H1u'
    b'AjfjqcvNAH3otkLsVCGBXHkX192UjhjexR06MUZA9UvDCgkEdcKoCYqwpgqgv+NVL9YKxE07aCiwcCvFW/MMiyoo1XGp9Waw'
    b'UdHv/OG7Byb8YXHFFkFgt8WxBS/lL37iuR8yinXyYgQU2DITiC4NPeWGLjmVZvu63vvWuNDYhLXKDdj/ylZw7S8Jjt1qtvQi'
    b'hX8EnHxpXvI/9w044y/b6Cu42cF5gNglGW66mSx/q7XegfxthWLEQlKL8u1pSqDQFU3C61tO8F/J4Pk5KloGl7v+lnOb/nTe'
    b'QL3Vnx+wE+0V/7qeIl1N4MOchCK0Kra7dfB//KwqZP9OzOuZDhsaDwFzTE4iJGCdBUfgYqfSJUAN9WKDQsl4oxOKFIJth+L1'
    b'y+HqMZvPCesy+u+LMWu3bUp/bjPhOH479DRMYjOnq5jQFJUg/KAM4BAg4i2APss+UIfTo2wgzyQ4ypIkY/FF+vGT/ZPy8hYA'
    b'+i3XRJ+V2yJevRzehJvHWZ+k7IyFwL/sGBqPedKwgrrMyCym5PuULIHnF+9/I9j3E3QuXByCr+DMdwz7xtNkbbt2wVSqJkKm'
    b'ntcpYUnnJSkMvVCyWDGXlW3ZaUuCbTpUB/wjjMaB9qf0tuVzw/oRiwA4iOtJS4+xTxj3FEy1EwnCRSVuA7XDtHO6+1+Ktmqx'
    b'wHzqet9RG+wb3ROTE7JkNHQE7FESTC+Sz9JrfB5At7eziTblgPJUq7GDsEkr0OszoKQwqjNyQncSZtlYQ8O30+r5vTLnFBLo'
    b'MDhadgHmAS0BACi3GGPKdY27zaMERv6XBdvnn2pE+TzRGyP5PIObP7gWjxn3ShvrNXWpgYpjDnol5k2gIj2R3gZQZSPmyVia'
    b'CiR3nIf8q2UzJcKe3Dh4lYtfitPaHh2JgRndAq2oEbUba2ZugO59OQpMaw0IjvaX8zBMuAtLTpH2d55EFcw3m03xHmpuA+CT'
    b'5HCgVKnkZzbrmjYxgT81m2CocSVtpoByDDIi8LXeeaqw2NFQ3vtT21dibNbMe9yPqbAuYeNwuTVI7n3HEBsa5h89OwUvkJF5'
    b'b8XY7zSWPyDwadonx9TyZbxt3jt9WJ1GdNn2i6DEkFMPFSglZzexxh0ENEB5opP34ep+hRyMxdSci/kfW2j7qfq1ZSOxRF8s'
    b'ABwdhElV2Nk1oaspWuEJOpFeFHAmKvQS4vGeOrrttMcY8KKqgHmSG8Kwdcf391aSuh69dD2EQAIueZ7IShz9AIn6/cJ0jU73'
    b'7IFOv+gg15ltTC26gSVHvF1SxFGuWXFR3bQ3elu/9QIL+v5Zo0BUooab/Ak4ZaBQ5nuVWx5bJ4EkgbJCuEkAfFdmIKUTd6TG'
    b'P6aPSgVwewlnZ1chGAUJ9NXIvj0tBcX58glrmq6ZWsfeqoo/cgMtgDjok3WoANMlOcpLjf+tWqgKlvusRwgRmOl2dJeQSIPl'
    b'qcsBYYpOjq3GuoZTRZ8tot22frY8g4x0KZCcSgixD+R8BFYei4IikOWfHs/hiTfgTWQ6wVU2FO6wrjx5o59hXKrNtB3JhSlI'
    b'I8lHBev3s3KATK93WZ6FHpplJhebxP2Jsiv58HWrLjq/DmXbtWVrPj+xj4BHHG3n/HH1xYeX8P1BIeOCokxmUrtwkcIASYt8'
    b'9q/CyteFc7rooerSczEayAawom3JD9J2WNC8CO4wEnsVMyYPUa1DAETLkR6sErqtPnsyBU9UMc8uPJZ5nsMnWvSN4RUVyyKI'
    b'kYZ0eH/9WhO6zpNS7O9LHTOP/BoUJFwSjZgydTPuy/swvg+D1G5RA/p0FsKsTHWBVbYes3xFuWGGf2P6FQ7TgotITxj9khg9'
    b'ZALq8ZTakLPhAU1bGSjz7KnWa0eaq+7gPvuwxQSrTjme07NDtCVQQ+OM+/YaWUQmqGk6byCS3TPDUs0QBvV9JTr+CkFcGHPx'
    b'RiXbPypMh6M73DZQtiQmxL/+12mC5Z1ERbDLIuINi9w7RE434PNCmCsOwfGLLdY6SdCiPLCDDl91Kcx+4CM9bUNSOC10vsYF'
    b'auB0IYtAKJBwhsvmWXdNVDczKQ1PYaJmnwZIjqiuWs0Eu1RLe7iQST8ihqGN11VQSww/UTtpkb1zqdtHRNgjF+B1YJ3tZhVF'
    b'YLD9PtOiXPoi1fR1oYdo4t7tum6tw+FJOziQJnnpRXg15NFu1JmsrKZz/lekTfp1iZJYUUXhntwFwcNg3YgJQeXAdOrYZ6pj'
    b'Posngiv8CZ7u+nMsE6EVlMPz985L4HE6e5b9VwlbNaX9eAYeFxf8i2aCdkwcxEEPbxQvF3UXVPHMF2YUzGxiiIkXrffrccze'
    b'oCSNq8F/4u+CQUCc7ijnArdHyNmDYkem65n+Z7If+4mhN0x8h5/ZCyc/lNghnExg8LXDHyB+qoZ/hRmiJEMZK+hOvHSWclED'
    b'e3xKX+jYjOwI4kVApsqkUw6qJRgjnQgcybY5lxEvT/gKMzsnMXVpIlgufXJI4dv/dwJPRAaFCW7KcZUdv1ta8YWUmpfGGGYD'
    b'L/kj5sucB6TS/PNlKCxtTurzYwkfC5bXWy+urOjsGPqdhwg9ukkyZpnTFJdDd/tQMhvUcnQL4eKknzLE7HfR4WMft0tsNuld'
    b'4w1DpzD2ESP/e8f+eRIr+phefxQBYdHeuNTCKNVvydfK3RfU3ggG+JUaWCf1fC80mKuloaoPvmBnSLlKlI1k4SWFGXAE6Bd2'
    b'TDcEP7KY8mI+tgts+FLvrIt1dCauAJLYJZES72mPZb5OQzmt0/8VOvJMmUBldT96Xn1n3MedSjkSE/YywQay/Zo7TtCuMF0C'
    b'0v8dYu5hdfP5VomuMOsFEa49M+3Ch68LbKF4uA54pNPI1/do9occC/3Ex8mb/FyaRsr8VJfvu3omlJBVMCRpclmDl7U7PzBf'
    b'PgRMsI9LYCmCPpa3N0MboT9WM+T2kR4oJvZ2JxmMzBaYG3xh8Al+hRcKNE6FNyGbsjcUrpbMlgpLsHEprMaddYIPHbDREg/5'
    b'w3Fx7APFJuLBQEWsxkBoFY624tY2kXtE5oPaSJ4uUmCwdOyjfcK62Cw2KguWAhuIbU5dn/GW7hEYN3MPdvQNIJwGSJaxVhCb'
    b'k6oP1QjVFTOG91CgPGcLPKZdlMGLs/TdgWvDaKbe10RvKLW+F0DjstV2gsX21vJ9YjzbhVnHUpTmuZ2SCA4darbORTHbtGPf'
    b'w0s+WLjbt++DVbbcakLElvmRAYzFFJ94Xt23lLDVTDYAvqLqihuyAW6p+RomKwSO9C5IDyLbF0Dr3yyczQBzd0lLF76AmwhO'
    b'ad34G6y4NLAVL3mt5s9a8DJlMvPzouqBuap901tCdovpdkyI7zpYgZ/AV2TAlNrOQWCiJMY4GaQDDz5FuKFbBjEXomSaBTjQ'
    b'dmH5uvwCJoOzXPg8WNkKVz4tHkV8sMm/t3LykoW/31dR6Kos4VDEa4kknVubs7RvTjO3iD5cHNGAv5hZy4oi4WzTQSQjq6kS'
    b'eu8ksmpoZd/Yp1rHVu6WawgzSW74THEiPW6ThQQtRhwqYhTp0F4q69+YuXYB5xFlo8EMmE/sjdJAhuICZv94yJ24oRG8jn3X'
    b'mISK11Mt9+afAh+uVMRLg7GaAC468uBDXZPDpEvjJB3SZ0eTH6pEI2MxcyMJuRWsx39QWFxF0gWcGS0w8XrExklQy7BzHTOx'
    b'8LyX/WYp02bSUGF5iHN6Dzr4oxSihedgDPF03d73q8X8JDAIylDfK/QheJ/8X++677FA52YLU9RtC44RYRSoR2W9BjQc8I2S'
    b'cUQP745GP22ZJfqWhJ7K3oyV0G877MkncAptifS62hwr/XgSkGHWe7F50cgYp89Nc0Q/cGocSH4CbZ1vQuSheNP8wB/SQyTj'
    b'a1u8ymRCcrVRfAAjK2Umx6mpcGhhXD3AMTq3Plz01d+utxlvnmGFI1m/cn0TfICYKp7TwQS+Q63uclZACDIVXrE75H+Oinfg'
    b'AmjWJYqaCv1Lt7bu+V5xCh6r/R6FIYV/UqO1AyH0lr4QX/RgiRwBmsYrhGWiXmbGhfC+KgfNTB7i/ZQh9WzXJs2CuQS6pbJx'
    b'30GCcfBqA8A86ZQGVNT2NEy5gX++8t1h73+/nZRXklXrTVEWhv5GFdAkggmz9vnOSwfvJ0OoWQQHflz2i3CBUXp1N7yPjnEz'
    b'G1hH3v0kb2XZvEmTvlbSbcrXCHZ5KS59AQgVJLvA76Q7ams0b5P2S/NGO7bkP+h7PTxa870yN15yzAShPTt0YAHP9/RFa7nZ'
    b'paANV1CYAXNTK8N7fGxXNQTYZ67oFFjQeciXa0PvToOz/r/2JloKAjBDDmH/HVtrcjJCY0g+48gLyiWRfbost2K9b9AqCV75'
    b'qWS2ycw+VzOREybH5vvyWmNS84Cx4LiQDWak3qFTNCoipjbTQmvOIKcHvYE3NhwiYChB9uI7QqBUC0On+hKRTLL+AyoIJ9iG'
    b'OhZhThStXHja/L/k7dSMY6w6e7nLD4CdNiA+5QkKW52qH+IHWPTEQ+KbixtZ9tZ0iKUUAiBiy8SH5u5CQSUJMu//zaax4p6S'
    b'loZVN+nS6dcPuQgsRy5asNCEFv4XW+MdVtLf1LvOWmDZDUdXUKUmJnGgoOQ1NaND+1cFA5O1u4aHzGRM2E/iku3DZCpRjAwv'
    b'hm1qiM9CqBzqubEPqZersLi78N92c5kAiF2ProgjGWudc9qL6s/dJjzFpioZbgZa5bzsBlrU3oplKPewyPNFXn3cQo0RDIek'
    b'bg8hWiMD0mIO6hF7HNIbhvj+DY53Pmn8BVQKiCVTJtn/tE/0bUodsv0G31zUBy0CHBxhL6vylP78QwRoP7Pe901UBiBV2Z0c'
    b'A7wnUj4Anh0xHTRgOPeWstIwbQkfM3hterzd0tiy+3mHN7jydhEi77m07eHbD5o5X+yeISSmmZnfP+Gn4Q28UfZiw+1XA/og'
    b'tAmCsfS1fTk5mGOiZoOsvdye1hv5oHU+4yw6m/Ky/wKtEfchXF3gg1dXs5lPETfkMMG3uE6Ev8dKPD6DJt84vBQLREp78mRV'
    b'qMT3vrYXLF1Y9IfFMBY8ivbxKdm+qU25QJbCZg3WTvnWol2Wkr/Ka9YcMSkUv6m2i4xEMGawlGmgyhBpOwLsY8HUrkfW3FiE'
    b'jj3BgB7XMiWet5jnGKOlexmyS8Qdp9LpYSRC42UqEHsjQdnMSSFAfOgG1MzD8PHJip2lq8KhwsVr9O3/Rxu6R/bYwq0fAUQ0'
    b'LKLUL8OJM11iySY2vw3zLGJJ2NByxUmWs76pkLYJe8ctrRRAeKXqeKD7kpYVV9ZpWpyR0o3qRmV2sRcQ7DRMOdgc1z67497+'
    b'mRIYoe7T2V20rINQA/7e2o2ZQFxljS/FoztxbGCvTZy17/Fs561Z3Fa7TlsQsJzPToFAgXxf+ps6Av1C5A7OFraktMmsAhF5'
    b'48F2HVeiIi9MZLdb6Y+I2pEhnru1tYNcMPXP9mkIuR1fXHbQPLG3Z8HM4CxgoyeTlZzPMZffXJmFkZtGVqtI0NVeRxJl2pve'
    b'berR+NKXHbk+LDnus8koXJvuulJ6haubGAngWAQdxuGtFOFpvpnbtnqPZBzeCuYaGXpOgrmtsXYNbMGCkZSm6uXmhuzU4Z09'
    b'ZvLc2IfKLebHDpXSvBOprQuDJS8/G1MvPd6JifZ9Ssn29mWbfrLR0Hkad2YdIcZO8pSt1tB1TM5zBmkIizU3osdCJf/hMMH9'
    b'ezKiMVUEHTP2jkWSRI2+yddmxh+c1anXuxjwewHt7LZw1yhPePVdVORwlXjJfBo4j+cpX7n1o+2tr6dQNBGbC4EWxoB3Hf6V'
    b'XQVY/U+duJs9WqJp7I5nrC0jNO9ncZPPiVcHUYG/Kd5VP0L3Lh31OeFPPpIxlVRRt/iUAfxAtz1mtCa3a8spXrU6+/X/O3gy'
    b'cqNi8x7xsk7d2byUOdAs+6cvRvZE+7tQSXLS2ncmWaKb+HAzKDHQvrrnePpMwntt2wJjnA5aIQAMlC2m60m72eEjbmB7IHuc'
    b'ehuMBdSBtMCtycplu/lXKLHObCNUBk1ZWrLa8QnCAGGsOiGLlYCZqo4Ya7IYMcGuucClKDsEqjUeyib6N81QdKK1eLkCz2dW'
    b'aLCOLq6UjbosIwa/dtItIAelF/io/DnVaZyMW4zVLGMGz6/NNpsbbn+GNR9tD7ewFKd/rs87Xw3weOGcXFw1rM5MG4XUXyZS'
    b'OAjPIevfpfQYTEZ1eY5D1CyzIn34kOe+pRKocV1a+SaoEGiUJSZgMWqY7zAWn8VGxMZdjiYN9hJ1s4jIS57eJaqnVFmSF138'
    b'y8x6DgIOxh2Q/Yow/YLNRfeJPEivXxGY/sN6gGSO7x1zDe8CjiOkY9341rHR650a0baQmDx/jaumjxy9E6cnt+cu4yRImUfj'
    b'itSH8iXWxlhY0StEJ5Bs7dTNcyQehQtfHcUUPLRh58pYTVIa33urSRDH/2Re4KEIfc2rM3HTMJKZ5GuJ669AYRsty386EJ7y'
    b'oi5a49v0ZzUiM7dqA8S1ns6hR5KvHNNxBYjqzL3/YGVIoavJk3X9YqW7usmVu4FMxtfU0EA1sESALO01z0tkZzIjwnW4Yx9+'
    b'U9QaArrVWe49VOax673etoU5Tmjqneo6DgQwk7vkvpO9qV6Q1qnUCEoS3mWlO/d0JjBW4RulQsD57EKnADXeoPZ0Z+hINfv4'
    b'8L3SMGM/wLqh4Kn1QxnAmwVIxy9VsuQNZfu5jHcWJUNoLpohW+PtRcnDh+bEt8+yQCsedWmiCGg6KtGlP7XIN32x9LtktgMm'
    b'EmNMR/OFA+Ux50LN/H0jdHujXkypKan8JW4SiGUUVAe7S7bDy1ZWLFEhTPrmotD7ZbxZsH7okGHL35Cpr7RRtO7O9PCObCos'
    b'gbfBrhwvf8U7JHw0ca0cxt9PTp1U1FGxFEhHSFtEVRCXeE3Dh73EeFCS0J8w1aGNpjZS5jp1/srr1dWKwb/jAmXe1QZrQFF0'
    b'QccLAZqBpEZ0/Tjn8DTKMGZZ5s8IMk2fWZPASsCwKyA540hH5uY9FXTDn4x0/ezeV128tWmBubZOm96XS2mSgnf2Ftf41vlk'
    b'RgFTc7tGSsI4BP1Y1sprk7/lDQPNwq9obfcafQPXKRcS+jhFI35ofKsWlXLkzVQ1cp1JIIQWOw/GG3ioafYcwceyE52zz2IE'
    b'Ukk7FsbERr7Awm12NaqK9SuMpxMeSST31daGO7F65B3dCDgNF6VGeDTPamjpLuYBi1UBdjZDgU48AFKlokZGe6j2pT+L74fx'
    b'S10b8PiMU/MpRl9hElQIZHvKcfJ9z+DeSnGRCk50N8tBo8HSe/RO/4ljR+hrhJhsq7DMZV8kunzplz5QzRqypI/R/O3svnbT'
    b'BPN2/AC9t8jZ8kvZWg77IuBujaMKkVhkRFB91lwLsVPBKtNwNoI7UJRzVeSnpKbAyraEO5qHCF2r7PWXuCMBqjFL9Dotv78+'
    b'wyOvqhh9Scx7roZ1Ww5cTof6tCVNJMgUNBgwwyKenLdyU6Raw2OsjLtIkV/lbUcm3HL1OecRcU7JoIUV6FCIdyQRmDzC5OG1'
    b'jrJwnq4lireeiP0R1ds+7mEQnBWbAPsa/9tgRcTlM/dvbfDBLZ1mpra8DlpYs8ftl7/P46sMt5oDNA3i1N5Wf2Z1wBoQlu+1'
    b'+S5MK20dgF7nkKJfkW2eFooaQ1K8FWWqLZsYHML54mPxbqgim6kM9+SAE2UXBSmm9DRbZZB1kHwGaIa6OxsW+EY5+m7OzwWH'
    b'yEw9n+Py4BXmyOu/iXXSwps0olrska8hRu5M360eppX0NmptoH8TMil0Gtpf6v5FRXjlFBfsNv2A3dgBXG2zUGxtHMMhAOmP'
    b'70MBx41Lp3Vx117HovDJxr9RDBp3e62TaVnZ1dO0I79QNqp0ZTE+Gc42l7bQbLc7XH4IWD+SR/vqnz0Nal1Url7lvJtPxpT5'
    b'7rwZaSXZC4GxfUCGrclWk3i5/bpJPUTeoYDvbspFUsBDnz6XaUpsGDbBquhxs0P/IFPp/bao5PStVuC/hmO21bnLg4KvS9M6'
    b'lKvnZupDgnxquMZd2ihm17QDbRNiRiLAsqC9OL5y9d/9rGfaIGBsnyCVScjAMTb2+9YyGvgREx3SMF85xdqRdhsFa4o8z5fo'
    b'OFNh+dmy9IY9mCul8AKvbMCBkE0A5leYa2ySRdITSgm1zik011hAHnFMu4+7dOzpA3afDv51we5CMjm2Y+pENU+u51eXYQDv'
    b'KB05TWefLpDH7nHti1Xd4NWsSNRubAb9tWij6KH5wG7JRwZlI2ip/kDP966vS/wartC9VCnWiz5bfaRoPMxuiVritcP7zIyF'
    b'1dX3+c3uH5+HhU8h6LkXmjIflASHlDtbl7sRn8r3PkhBqdJOPQba8FMD15nVnVC93CYo+jBZKCxscRn0Vb0cVr/PYrecKcEO'
    b'OQVQzWH2fKRlMH1a2u+2JiC4ZFWh8E+h0A1H9+CzN1j6bU1+t8EcyYbrWnXqj3sxuIR3Ts+xduSoqkbMWOGBshtr7MKwZf/Q'
    b'lSfQ49itEzGDmOUaJnedlXfeD8vgMjqc7C8P6OF17eKzg+0Ib8kl7JDtQsOKUEJAop4ix3mjSPnFJPvDkyosdWiq+6fiZbn9'
    b'oxitxzDnxYYerD1RtiE+dkVNfGpbATgZ1e2M0Oh2AqFSLpJNlw5Omu3DpCXKE+LFXdRucoNFd3iy46Hqd1H265RglSpCZxoO'
    b'o7vSfittrTBTcK7ZMSjgf8eDGsvzK1kiYfYvd+bKhS7PWAUjGG/Iup2+lOOp9renfkxBWm53hA9MmtgJ1zsOaQFEDJAsbeiH'
    b'AOyOeWL9y99VC8ymHhFG9AHDUyMzTSduUT0mp8B6MpZmizAs9Op3xIInHlWhI87JeM8zRwejlaF7L/bEwfgTxlewm3GQav8d'
    b'E3Lc0ig9GDT+l7Sn2YKI/LhcO4f3BnQjJebSWh0MwGRCFgqhDfZvyUeC4IPU+9rWgcd/WFaQpr3AHOPjuDORJ7t6T/hGlnTF'
    b'TrXgoOocyrUKc+8MzNlU2y+XQ/dJgYX0MeIUhio+BvIHuq4scwIz4HH+mqOv9+zcHdYvGoU/Z67J1WG0/mIOvBCLf1uv1rxX'
    b'1MF2yu5xrkH+4Bg4IiWBIi5Hpk75YsBD1AJUHoF3Q0Jzn7Xw5H/gu8R05cXo11dxq/fIQsro8Ahib8Ue3zH9pIc9z1nhgcev'
    b'GDcoSs2Ai8VBiXR06kGw7bG0x8yDayucJL8amIvTaeu9keEQOiXyEjkTpYsYhotWWVCY8tDw179id/js7Mn7+4un7hTasAw3'
    b'atgCMovZQ+0033tmdMp5//dMRX2sJoC3q0uDgo2j+W2RDf7urNT6xp/TuARMQF4Uxg9su5nTGI7SW7XMC4S/EICQBUHZm0/F'
    b'Wmi9tBes3AAnDKjy7jczE+wT9T8OhoP+q21nae+UzmM/SJp65R4ZMeFfLfCOBMLiJNVMoOC9aFre+T224d6JL4KCn0WwSZ5E'
    b'8Ys3oGaCzbEx3bjYGFNmvqeSR75rePAc5fF+XxSt7Q85eSDT9JLtyvb98mTf4tlQCtbsDRvH0Z1KmW8LcJweuANuw6avA1EZ'
    b'5+2tPxM7ixNJ5E1e98/YzPWcEuskglEopjD5HKKJDF0L3p8kInK2PitO2ZOeBX1qiLMvl0D9nsU4OywOoLK3en/c1mCOTNh8'
    b'uLpQfoqJts2+QflDvxnVg+ACcE59LPcEQzyrKgULdUw/86jc3kzckSjCSdjCu24zlNQbAChMn5EVpFqyNoC1L2m9nd8ciYYu'
    b'K6wAminrZV49N4PTMpsKsQ+PtvbOfQJD+C9G/8gu20/sWjx6boj+IwEwZl4IRaftjEO2Byy15QbyMT0ToLTY8XBZw5VgNmyK'
    b'9QWE0byUO7MU9nR5CC+ysW3SAhSBl5YL+869tIPil6ys9Zbox07BYeRgy/pjt2qJ65YMgbzlKtzXKy+7XeRRccjr6M1TTemc'
    b'ZVjkzVQP+DHMQy8+hfP2k1fgqUVACYYIa04OG30Snvn+utLJsZmNppu74L7cbLUQAumRS8mp97KPoSQy0WzxAtyWVnfsctYj'
    b'JJ7S5ydrRq2TeApzAOQyRWt3O/V7JBM3I9YowJZH7+jXM+eqwl8bfSnkpCulTMaOvxoGENJ5y9xWtsTp9ZMw0hx+8gKVFVvc'
    b'KoDfR0/FxVoWVTJad/K6OAMwqJYtBXJxfRXJ8bfl+EqKy3QwG1YJGfCIXQi2m+VBmFTx8LttWU6389X8kKOqz7a1Yg1By+0u'
    b'vJukUYc//cq2XYRXmnMdfPKyOZXknebAU6Nyvlp0j9h9zS3G1jYz5Sen0Mg0t116YKqPlGKwYT6725RPQbK60yUDp0MdKWS1'
    b't/UQl13/f4piG04sVIcRhvo+n1o1RgrQwhtjW/FooOC8fWN3gHnAIHyOwFhaF8lVscyIviIKfSUDp3O4kl4xq+iBSOYihpck'
    b'GujX2mf7BVSRulIEllyhZKwxSEe/YYADVC+1xdAp1bGrTptw6Zl/ytMar45Wf71Avh5YpkhxPxObb63ukb1GSTD820LufXgA'
    b'HCF5KskTdesCMHxp9HqOZJi4wXxfMnpLmzfrEiTxyLJoUZ+TzeCB/hgiVzVb2+uC6v8PdY1NstBprj4Art2DPwtx5TQRNXxa'
    b'KpmNQaH6CMSeh5OGU2KBwUnOYob+RmUnoel8lJENtpgbpWQQ/FJ2CvDaUP1DKPC/F9uEshdu1PB45duGWDok74LQoMEfAPNu'
    b'HMV8NCZFXq8kS415aIQFH/ocCnfp4yq7/Q1hdY1nYe0vDfrHo5D+JOTkppO/lGUlt4zV37Xo554w7lmNP5BJqfn+xLIDRKZr'
    b'c3kriqLVFI1SOi8gTvpwmHk7sJa98LjMOZImowpblWG2hjo7RuBx60OlRqJ+7Qt3QM5kGXiWK4RrldS7uQ4Ac89b2zlv2P6C'
    b'owef6ZcFb42LqG0xz3LoSdunOMTae2RVIJqJvaluHTdlNUFK8aIiGVdQ4v4m2gtsWe0KVxrXpVU0IsmnhnLQxNSkdwFja1RL'
    b'6UViOX8SYa+TD1BcV/kjestW6fcduU96PW+EEfY7UxjPW8b4itQFB9hL2xibk0s4lUBfeDf5l2Dg8sWH3OXLFeicDQfi4ba+'
    b's6ETRJS1vYFjMA0dmk1I66Ij+rtaZ6NzodrNHe7hNIRaYBVfX0gGJOwaHb1BmHMuZ9RMQdsK0xy2gzDZ4oy1t9BCDB3CZj8n'
    b'spT+0V7psswKaeqwGLXhb407ThXZEC63wJnRjEjxXYaTO/3tC9WuyWcUUqWus2zS5sXf5KMC/3H5tSdJlpV5Ky1eGZqSYzak'
    b'a30s8gRWOV7ICkw7zcqHQvcpEYKkniC1VhR8csLXzyI8DF/vsKdhqv3Cevv93ovfpAm1nSaG4i4LVwqcJsK210R5l2tXBb1p'
    b'9jAFzehFbkKPi7dHv4xPqtQzjGWJ0pNnjxDfjB2NAhkA2vWhkClq8cBq+ReOg83lUrPcaKsileUQogKgejbefqm7ExOGK6+O'
    b'FxKMwZaHbEGGFX4kGFsZ1zVNomsbk5SfXcZS2Hp0CqFCHm4OqzZVEEBUJFC2jfHJ3IQvkfBuNkYQK0DlKoJVhQ93KiMWlY5v'
    b'u44w5zIO3NJ2QfVXeYCd7ZQiO+Rbzs2uG/+JQtjxgHTvOSugk4c1lGQAvvUxjQMWykjY27u3V5VHDutz7FOzy7Z8cDhAF4Ou'
    b'pyPqRRw2uC9SiXVQeoLrhwbOsg/myRXQdOQBxz4NRadhVIoH/RwPngQDrr4yprbzye9QoxdPAdKCFhgJ4DYlfeIn+8z7if2x'
    b'7Umo2ri9eFE7bHHdoKcMnP8n9rQ9z/pdd2UKwbuAJYKx9Sl3m5ijeRKv2696IKJLX8EmMd4teMdjb+Sk5HwfFdq0bwcgd6fk'
    b'CzglXbqfh+oNeyLLG9OJizUy9/JVTWWKwZ1OqQZD+FRPOnUdPAx4uEYWpJcM/XF6W1QA0J41g0wPD8nkKN21rIDgKhAhCZKK'
    b'JC+PT/EJfKplQAAR5cJnRGq+7efnn5ez4ez2cAtJCQWrkinEbqdLakOD7XXbVaMq5z7sYKR3jztjp6CE6I2fgiCcxB0rVeBI'
    b'jYDXweVwk9Z5sk4prJqdHymeO5LvShWhNG8QM1Cdl2oiJV/NjLP8MSfl9QlO89fJN+RDX01ygw1fXyVHxUdjtoSOYyPNy9q/'
    b'JlikTkesgDQo+Vjf+d/z5rzyxqZu8LGDA+BrI8t9sul7cadJ7n9f2jC/GQl5V84Dz2/gFW7WfC4HTtoA8mtVnwvBOHNDLAMk'
    b'HOwqYGqDFC5cLmTo2A4Ecc7zPV6Dm1Jl8/HMWouxxmVvrQ21DIf52ThuOLRTw/xEWFTXn49nCQDpHw4ssZ+N2U2ULr86zATy'
    b'7SncmC+pDltpwub9MSIKbvccEDt910KdfYL5c6686OEtflDZbp0K9SngziXPU0zU9ZqMp5M+7JUpwznsqeJEb61EY03bIbPo'
    b'nR7Uhjw1+Kv/OfhfjPMox1czDR1TemHTDdQvktPrFgKj1tb/RBmtsw7IzqAFdKeQSPKuzzHiMSgHWTod+Ck0BsTksl2z6TtF'
    b'reUneu1iTjF1MukddFKT/Z7F+RirsT0wZJxVsmxr6vRQ0vY+lP68eQa+tObPNi1ysN73d1413rbip8j8EmFG5h0xh0d/2z6e'
    b'/E5wVUNO1tj40FBuhXgxm/KXTGmLq5naoEWHA/FEggKTXml2W3kwBQQOl4b+Ve7j+wpHfmry6B8rbo9gDdV4E2kJN5kUSJLd'
    b'4KWH2MmVM9lS8CiqS5zIQDu3SI0pwPMOebTthcp8Z60eROUUbCuSOWS112OVoeNXP1wL8dS93iRBWvEsMWHER8/cLAbBYptn'
    b'fhcek3h66/1/7ZFyvdFaIkvX/3r8y38nbnSJs43Y3PnVD+mZDmq5FOkpJaH2ajVSnwp7WS/+CONmg4yMkon6Uio3aJncu/+O'
    b'VU0AarKlt446kyo5jE5X8lWj++DbhxlWMGqTSY0Wn7Wm/cDsz2qFQm+xCJCDjAAFFamBYyJ9I2guSB7jxcuNUwJHyB2OAIaW'
    b'bpLtf3FjHXaYkjsnLXMutjgRKkPsESn0Bb5uo2essJceNfW/MJxdFyiAgdABjPtemS1ecAXzLJ/9enQ/7XY2OwX4/FOkY0el'
    b'EpLNr8nKLsFd2gU27OtbmguTOJ42mNd1ujj4H7jqHutNBbMX4sanplPrRqEgrYI4Jci40/CvWcxXqUsTvfMTxXeU81OGvuqn'
    b'QIAvPJjHC28Skoe50G2IqWASBOaO9O+zSDeP6Bt76Shr3aeTzxVTYQxyfHRQ19rbuPaR0mjC1VHVyRgPnTclNo5g5vfMUxOS'
    b'Es7pDDcgnc7vRk0xhQhERmU0Pd6iUda+cBb0QVvf70R5JISDXMhlB9Aw9EIuiABQaFZ/V8/tbG8jtYit3qw3StVT0rR5Oayy'
    b'xsXOA/zy0h1BF6RQEigBP003TLSKUOk2xOBCyR1mih1nNDqKenOl2tRCrFXTfK4I+q5BKLrGQAM/d0SrrEacbuDM9Sx0LPLF'
    b'UPR+hx3VnAvYTsEI9DxF+avfcUThLydCOpHM8v1BAeeGXi6FkbC5p6nSNfRvcElaQN6DTmqd660URasutlYW6yUCcCpoqANI'
    b'PgfbSnEzt7Y9BvPgSdQ/7f6TKPAcxCcrmq2J9koz89W+G0wQKuiLPoHfymSgvSAqEzky1A0bZmefpiixf6EwsrleC6zMONAI'
    b'fpG21oiHjOFTVoPqSLfRl4Jcj+dVmQNcOfHmcdBHuZ68KzYUSuyesyewO5c74iu7znqkqcpxnLV+H1U+0sNi9UY0tn5cTULc'
    b'kMmhIGGSAN2w+QLJHSPIAFfy9awt8t4Lv1wOcZqNRzLeiOi8ODBPYNa+52kgBbmq8ejE9HVsrwgFkDr5cCloB3aTtP1V1l5D'
    b'V98lqXz7pckEwo8Oip8+1Gs06m5xSjs4GrNvUqWna8Rv90lng6sa0jaqwn30BKRIBuZ1RaOIkxKya3WrPcg4Pf41rk2gOZiv'
    b'jyvx0fyVbfhbyogcEYuOG4BPwY73ODgetTKeGWMkbp31HR4ySTuQEGEAwEvTkm0dh7HcqGpQHuqmc1NB55miIm6EKVFEdVM4'
    b'aED3rbPW71i1hsWt8BHkex5NyEvLokw/HCSUgtaxiOF2mPJYLMVd0njQXFWLNN8js/13h8gzDUfnD4h/vyaJhi2M2ofpy2IL'
    b'5ksSmqcmnj9dp5xxTrDOqqQOHmwrezbLzD5DDL1SXkRxOHYT0gooGAOabYyHT6mDkVJ2GNmbYbMsm2qjqojzMSH30sByfhwA'
    b'QEuMgcGt92qxCUkKJCtqSwMZWnGIsXvIHRtyHq9rFrFLrpKazMnQzPPK2HolajTGmSab12ZYxNsLES7iUcPZXjRfTiBhQpZf'
    b't2S6R8i+ePTF2/Huiai8cG8ut+Ljd2pJnHRCY9GUgqC4uzHTvtIkYnDtsI0dTKm5oWOUbgm0r5tBFEIPO5R+nYtBPqdj99X8'
    b'aHl5FCE+mHDM1gIG18yDDwAB8xrZ8x5WpXmVMgtDxqip8rJhHmAraREZ2Chmt878JbC7nfl4ZKFNGKFs70o0aq1okLmshgvJ'
    b'yKLWUHDf7hNF6pza0EPhOV9I++k/il4xRyR8r3YbMqUu8IGg7+ovBsjTPYs8axBoGfjgTvT0fLKq91t5MYYhraGcL+kDlZ1l'
    b'zGBCjmgRCeNGk4FT/E5YE6UyHXzqm5w5joQIMd8oYRXcMRk0BH8WaCliLars9HwdYoF2fc2eczw4eh4ORde8GLBdvs7A+wjx'
    b'6jgYkAOmcs6LSBu+KIbn3LVMULQWAeHCnVuEEgJUJdouyWXII0EybbgE7+pO4IxUjjz9NHalEIAORmsD2waNq2k4czOB5aXr'
    b'fCccgoVps1XmHxGihOWvu1LwtWOUG3Vr1G2by8UCOGqytFJf6iE+1voeYAAyW7ObIamEtG00oiaawG9WZV8c8VAT45kTXKLq'
    b'AwvHZqQpLaPcQRTp3KetMtuH3rHb55xxO+obyH/RLLEqqG6hUSARCEFzQ12X41dg67Ate9DMHoqZLABM9EhesBPRFCZXldEq'
    b'HgaNva2EgX+NR9EiQzke1SaHSTV6i3iH7M3VeKRNrT9mE6+bRPWcefv7H+MKYdO4n+0iBv2h7ESQ9sWVh6OLMlghnz6eZOa5'
    b'vlvDqOITJqSSLrA0z6y4oD/ye6/WjzArUsZK1CTdFuKTjTMp8fpR1Yyfdgo+PYw9EbOvi9oc/CD4Myvjkjg5xqExErTkJGaW'
    b'Z8Z6dl0Q1bZZsJp+YD/Mw6EliJ30XQDW3OvU2thtquptXaCRTyIEnclGSlOpiPLXdjujAfIR8XzHQPUIiXW990iRN57sUzri'
    b'qm80PrwlhPTO0LUI2KDPmxuOHAd9hTtNpOJpPpLpZCKMIBHq7E0ACqaC3HaAqL8nAheMMLQrZLunU5OaXumvqy4vJOpyg/X+'
    b'XFGtprENe8F5ER5zcdK6weRsNryS08bcMN3UealU5j2BA9ePsH/fQ60uR8NzQ21AZCfbFdX0YR9ya1PaYuAneFulabR37s32'
    b'D7sebZMjPAC2IiRUyGwyonOxkLrLpwr/gvtIxtKurL080vzBz2mKRXXkuXYDM+9o4kJjN8CnUDmpyfSyE34ai3CHKsfUiDLe'
    b'05Xqev0392m4qrQFg7KKyym5blB0h9NQ09pT5//kZ0q0qmSARbMPGSaLfVms+a7JrlUvKaxATp2VsUD5HoYU4b2de+VmH+kU'
    b'cAw7MYonro3hP1s3H30FCKtRq18SoZkzdbtysseVSkwL/l32ZMffgLwEJ5UeZWPNPsU6uGX4Seb+50QoBLXxc82MiNKDASO9'
    b'b1EynN3o0nLrAxc7XJDe1aD2yb+ZixNS3hpyYN8pwXumpOxuieSoeGlWc7ELbmwb/9xXj449eq535+GsMqtQ7m/OqVto6eU9'
    b'9icP+O+985CTEhzJm9PTlijivy6HzKvicuFZYr7D3j/dZNf+baIwKXNcLyUuUJ2tcAhRzAuKHxI5DkHWKpVzk9KxYn4x8hH3'
    b'YQSDdyBRKF947bCaDydZTPtCeHv7da27fvkUVKWzePyyMgeV3l5nK6QpJGqWvIO+24qUrNMMvf+U5GrbHu0bgr/WNMuulJ/4'
    b'eTczVUT20z792FkoceUFR/ZsQZsNv57sd7tF42YRfXq901DECwWrLzc3yG4jyCGuwthXus+bljwR4qHag1K4UX3tU7RhOQP4'
    b'RTJdBOkedn67NP4XfDU+yYhSkoiusOFSGBCAZ0FY+eFmAGCB7u9K06VMSzM9puCk0K7wrrakaJh3W0lh2Zisx7H3EI2yPZ5L'
    b'3VT1Er5dsauyHUe72Iy2JiJHGYAZRiIHlExUAv4sBpGJA5aUnWjAIXNi68jU7jZwSIQ+nIg4PsZ/KI5d3Z8RQEysTiz70piK'
    b'uDkpJDyyZ/IbVQbSDt70+ca+UxZfFpnIlAveyshD2dMqEThamre3FFiriWsxln5d9t/1ublRPhVnp/igfdmg77uTlGdUd5Y1'
    b'+k2Els6WdsrMlqWaHL2WUQ1imsBLjimDy0NpJYKjMNPUA1gPqsl7h5HrX9uPw5p4h/JB9QIs4OH1Rlj2G/OpgTL4A+EgskUg'
    b'jFRtNvArNF+u3AFIesm/kuYkWZeTBHWLEORN+wQREmXpjOFEwYnnOKilmWLWFmGvbfAQ6N0q1ts6uUd5IFw7pC8UUKrOyx/y'
    b'EqEPFocpypKP2/5uhtsJwAkNG3nbfritk/d4tBwSUgN483YAvJsksAAHeWsmqY5gDH3rHBp43SGli8wA3aTOWSmA7CiWqKHW'
    b'2Z3+d6mVVYqwml/HS3ThWXr/ApDa3bzt/wHHtC2Y24BQUzzEdST0mC6Itj7M8H8osA+QdADQESYj52yBSIuhLW4oaazVNquS'
    b'u8X558HbYGoY+yZp2WltnwonYsZv5wld/sMmVXlCEVlosF6WjELaOwLAw1U/YJDd06L/YT2bHAZTIMdxb2n9M8d0n3tMGuSr'
    b'yGQjbNSn4FBtyRBe9u5rSqP+Mye+fLrmIK5Z4IHHO4apAAh0EgQrbaPdc5DVXaA/zfZABCG8u36pj902LzdT1xCOwPbwYNSW'
    b'J9VSJa147UQBIvp05ir/NQ5zb8kkix9qNSgDgxcup8fzr35pH/38Iq8qS87tIOQQ9Q6BwVWBiMDTSvcljKcJn0Qkw/CZ13Wh'
    b'HR4qBfqfV63jlir+WJ9wexhNTZfaM4RBDP88Tzh2iVxNkcgSe4r3KcuZ7+//Q3K881O93oQbJNYtTVS2BsX6s7/X5KdRnfwo'
    b'Vc4X3PqlczxfPVZeyN1Sg8mShttdlXzJO1LoH0pgPirH4XYfwMBajMBSPBxIX4l/46pW5qbZoqrsOR4m1NAkkEBBB9Q9K9Mi'
    b'W5e3bJqdTke+mSxekoK+Mvum8TbQQ2MJwoaFr6935Vc8wi1YPlBMeEXMW8ZJbWN6Ba3Fgr65mEL5VAwqqeeaIEsc9ODuxfPi'
    b'oZ4tFkJeFjnfz69LJ3CekJ5WLip0n0zE7UVw7evDxr6oJOzKL200kY+tFHJB7UuwBhjlz0a9ycuyp9DkxuVmwMtH3Clg7cl7'
    b'0kHc+C/pjxwoYaAsC9JtcjN64aTK2ZaudibpgHlq3CmxQNOXdJZbSrhQ6w+NxEDYlLYDhDqn6xzMt24t2DRjd5Yx9C+lrhCD'
    b'NcMcT3ys1bunhFEDbtFspjzB3aCNE753MZJdde1d5iHiZLUMYQtOB5a3BaGZu4U7/395Q/Hd5xxwgwR5mTXsCZyP5p+9PpjD'
    b'HINPohp/rgK4m04V1dUuwIEBmcOFBWtpbNSqQFaa3hCRGg9ydqGCfvmB3cGn8iG0CJy2OPI7zmEaef07bfwEXoGXmSHPJMB/'
    b'UdQNHhWSXQgYBScdN0do6Kl6UPUbpECWoT1hT3o5na2e5qq4LUByqZpMnrkJyfi6P0QJ7kOh1PV2fTotJ1atFRkhbJJHwQv7'
    b'BcVsH1j2ZJNjSQ4J5ZsvxjPFkoyiVcW0uVkqfRV45AO2E4MU5cfu7pQs6OQquwQd0w8GpidptAPZv2alh01yAEiBoL9s6j5G'
    b'CZtg3P49M5gKklAkOxQZnq8H1OeUzDwiEs2CXyYht2ClOddYRNfVpMj32Kzi0gQxki4yyrL8omFToN7E5mZHZQAUM7VzJCQp'
    b'OzvDRgzXy7bnM4mxDANIhTIZoy0BQLCTPGZLnlBuL5iDlep0V427W5jbzG9P+xWYBebckFYWJ71N5WYpHgKRclUqTxsIiolY'
    b'5f6h9GyW1eu0gpqOcMjzMKJ57zq3I/yAizskv6GQmktigyDfhFAW1iBbw5/dnZh0yIEyUqnc9jQv1phWgA7f8i8UwnMgFWaR'
    b'VM0dnDP3kUJ6+qmapb7wtN0gKnscZGVCs2zcAgJD1VrwlvQz10cVcnUOkJ7AoXXS4uwP//KGrHAvjmabSgDtGrqZdSxxiwCf'
    b'zdQzWTKc4ZnBARu2CyWMgPKnznARz4sZdANvdsi32h0JB4v5XRniNh8HVcfOodvZ1JTyX5Ij17fPSi1RMs2xf7I9SInYvdpi'
    b'jtBqiJZwNmLuRLdCXXJ4GKeOPImEFJLoGk8/Ip7uY078rDvipxR19HVo+Po+SHlbULwWXWY+tnkfexPAkY54VGll7h+otZdu'
    b'pmxwSq5Z0DRn+N/qikyBejZRNS+MwKxYy/dnXCsljSnlf1VwTTVpS3TEbFt9ZxHlowPizN3yMWNmkIwLcULTZTmwhKuQDLyd'
    b'TmZS/hBSz3QsbO8aNlZBDuBdnfSdU6rReREG+z6zxbpYgVMFMS7V5ckk1HzZAdYx6QTCqgOP7QxIgvyE7UiS8kEQed5dSrFY'
    b'K/m4uN2T7CeBthMZzeTYP93Wq8lZ0iy0W1PAWOns8+g6wvoaXQNjsR1+5BABbsMrP2FXf7BxnItE075cF9/zpgMXcFC2u7E2'
    b's4kUb2e4ZsE4TmHBkaNA4D5NUoL9sQum/zFDpvXRU0X4Ohf6jfHa12pRNRSYca1c6jvX5opoW33HwpRLhLzZyAaMiY1y6l3N'
    b'cFTHjBF8ZN+qcGGP7ncjG/QUOPCuzrSfZ7MGv5nO4MdUa7du4FuHlH9kLBAIdWCHf11/Orltg8Jh136F2zRNuTlPdyVDMj07'
    b'Gk0pvgq+NqVx5OvSl88eUcogbiGscup7UTx4pvmJvS2A46s6lNpHG4SPJh7/gm+Y+p7u//4PY7fo9Fbc1wTdO/W7CWf24+E3'
    b'hhHgy82aFF38LukYWtGWcOaRNT5C5HXvMcGhLwLB/MMgOhqNE/MooZQgfLe/ETqyV0mUJqLRcJhCoocIHDFKTW+/wdamgMCM'
    b'dn5/4Ye8+tKGbBFju5gopHpXGsj9bITXgfbRY1BdbWAAzFoP1pBsYng/sCsFVhUsqERwXw6at+1fVVgVoEEtmfvyjDZHT3s8'
    b'xM4ajuQYa5xRwnQ4eopaOVnkMU94320EdcYQ1EljmoxNxS67uAduYPkEo4NP/jk9RgjAdyBXSOHoZ82kfe3NT67W4vHf9NIF'
    b'y9yW+gAfgv26Z7B99oYUCG1h/rCZkWPaRGn0ZZJIGms0SA4xu0rRqdjNUc1JMVS/1gNP59zxGUrl+trYPf9wgrh5Nd9R8a//'
    b'tH45VRcjABMEmCN2z5gP28dVtKDjF8uVd6oTwkEEuH2csrn4JvltzDRCXO0tB2uRa0WCTxMzvdIcpoNVC+eqs57Vakz3smAO'
    b'spy4fULHmOQV5/h7PTvNFVGP1+f21+aQxBF+qe+jVYkrc9xRpvNkuc24zL7SK+stnaapNmdav8+dq+JgyS4Rc69587nuu5Me'
    b'PXZ/GxB9wo7FOV8J7tOiMnXfUsZ7LgATqHjKyJkQbph7LVCYIfT5pb1XRjFa+G6OeU3TyC2CzRUzaQTUrLIqlrOiuq4B/9Rm'
    b'w8qdOkLBYsBcv2oagMC2qWywqGNpoUq1dD5RYSx82P61mys5o+xLRDJ4+JtpVybIzYoAUpe0WMxXPMO64/9Q9oWHyLMIfbS9'
    b'1rowBI1anE6bLYcDSiusNe9kWZDD4p7TcEQTS1b7zREmNwI+PFL91b5JBXWanlagqJFwbYuev3aN1V/bC3RX2QJcts2mnx+S'
    b'jIKoygb7PKSSuCtjp9Jri22nv9AuLlAHc/lN2nRQNLjuOquMa3MP/Fky2cSABMCuoO8aVxRpI2zSaZYa3rWIL8+Mn9ex/PU/'
    b'Svfnc1HXpgiflbLBt3HvKbeBLityUIVZKY+7mp3QTQMBk5p/qDglu1x7Cm58g+9V1Hiv+uqshIbQsyDW0rcdoI/rozhSdIK7'
    b'ASR8zZq7wpJZFvK08mdmJDzB3bZMrjCNbMOtHCTKUWfijtRiRhQd7ZAXjGu/+OxWkVTktiJMKLkVmisQqnskamosrmybsLQ+'
    b'hJkp24dt3Yv8iBB6rcobJXb5koph9B9CE7kv+Yq7MwYuwk0eK6t1WWKwJ0w+7OCWK3gMeGPsV9AgrRKVpUvXbuuC2BmT6Kqi'
    b'nix4xdIJpu0hvZr9yXM4E7WebOSpzB+HwE5vw8857PBxSt19rWPixRJEbpBZF4jVRf1l35+v39zI5aPXmPG6yFwxJ6er/xUD'
    b'OMOHQ0YiXXOtFytCezkOb73Nknd7ZYLhd8k1nn1tE3nA96vX1wckgK06Q4OLdOguR9v9IpLMw0K4dTmd2xugiBC/6h4cNUo+'
    b'/9NlJIsp8B0Chzm9+A64vCIZqJ91a6PXSrrIqOKs0RmPtpBerukblAqJP3dwyxlHa2faQX3z7o3HV1ZtUba5iuuqv79RO+Hn'
    b'or+DF6ioCCBrj9vutf5ipYrT52AfPSUKKf2UPEJrqk/CLe8K+v9AmdGpEFQY1uR8stgphbS5aMKVURGTC2Rd4JVcnMAKTey2'
    b'PBEZjXh/Ckwbzk8n+rtxsZnhCX7sIVURjpvQscNHZf53SuLfuzb7igDw0ppIemdp7JAu4dRIftj2nA9JosmN0RIC6hROu7AU'
    b'6nVrQGIHS0XQ0UsOpQC38ru68fRsuRYvnyO+yNoEqmVxXPNlPE3pvHtk2XTHELRvydDmGGuoo6VwdORCjXVhSAPCIaigM5Sz'
    b'YV5Q2vXEnNKhFDo9bPTafqwFgzNdCUgAtFRPSNJnIjcVaLDsry8hdqm+9+NQYt1N4fj6E8tBIXTTtMjJjm5nMjHMK2FQUc22'
    b'NuOnE5WywYEuwvZUWFQObkQJsCTuQhQcaBUwYuYvLwyG8KgwVVnn8ziT8uuFUV64r4e19U/B3UWU0HFkTzR2Vs9KJW24GHn1'
    b'bgw3keyJ8kYnnW3q4lXYCNJrKhaUNqDMpDyQ/m7ptHfDn1uyfno7kBTkfwqRP3UZwsWbXCeQU2KUzx6uOF0FhKA1TN5CooCd'
    b'4CDuGYSN1i6MegEGs2YTY0QzQQufcJ4XmVV8BoBgC9OMWyr1u0ZDgyCjObRFJ0CHOiAnVuJdV4eXBQPjIhvEy9XWd+o3f/PU'
    b'ToctLC//MxBdn55zzsb2D7tTfLbMCjXw4pATGDPaxCqigZT2pTRQ4b05k/fyYhqzJAwSS+3JDC1iVNrKR7KduXR3KPmM75Gc'
    b'39ffGaN+CRCF+Kum4iryvSp+uXErr0PL2T0Vm2iVOwOjgOhnZbmAiRB0kyPz/XfuOAoHeMi16Ayk2dScD8zfbVx9voMlM/D9'
    b'XDdrVOQFzTZWZrp/UpcRk5Jd/ApS4XgqyoEeIv3NIXkzrqF+CwuchMOX5clraTwZkJRAl3RLAQzaZnHp4n8bXdt+9F/8RikC'
    b'y3hUdHiZ757rBFoTO1sFnkIK0+1E0I9urH/8IBksflwQihB+26Fbt7STDfwIOGn+aPvGPqXE6LX3E1CAnGAnNvLA2+VPC1wp'
    b'vyYYdFK/qzR5pRinmpiQQgAHN8fGrFriHdviQlYPjsp9GRMHjQc5pFZWbeHyeCrWvsj7BHQEwjoy1zT3iYQcTmapgV8Fczfs'
    b'2U0CMaSndn9eSoaussMMzpx6VEN3GAaE+Agf1M6hMVmXyDfqOIY6YcU21lR74JORZfT++cIAw6NyCo+n1MrJLB3f8lKMmaw1'
    b'wKR8ykIx1c73EFmF/4iXSHOBAiwhSHGC+KlBOYE2a5Y4chu2DKrBBro6ztRLQoza4qV5KKSwluIlP82LA4SH0KhCFQ7Jw5/h'
    b'that38ZUyDir/iKQLEHSSxVj7Caq5HDEPsTR+yCqWZdeaoMBY3vRKx1LSm/ioG3BKsFn6vpeaB84r5OnknArOxFgcHw000di'
    b'MnA86mUUPhl8doxvdHKX/MaaUG6VS8L6SPvX6o/0non9xlEJNyk4CIQUADrcVW2ZEHVhpH0HJBEKpIlRB9ZiXi9dWk+Z9fpw'
    b'OjMoqEqHGJZ1YjxJiuPviGI5V0+eKvFCoiqHtCGvwVjx++O7TipC3KirVK7E1JBoz26MMVn7yqToqnBotpy2xvYUA91ALzM8'
    b'DCVVIH3f07J0t3RXThf1iS0JjmMv3hDx1ztDnjLQAJH/ZZ1O4vP1ZDeVO404MfSDZmGHPWFH8oYe4zTpFDWIV88D4HPbbLdQ'
    b'4hIz6WKqe3gn4GE1VZJr3gXUQQcgcWAY8lcTUysXH5pt+kEBhGMVO3bh2hA2AvVFJ91/RSIF5F8TdziYGGwqqhDC8Ll/lyD3'
    b'2io+bc8MSf3yr9tsg1OEBJSWDtwjvvcxNSWSrtsORqQO8FMtIgKlqc862Z1V2yv9Wd3ZnGip9AmrWsgDk50PRY6SLEhcwKbu'
    b'1HqeHWM49sQcg3IVLMzhldO099XEqh1f69hd9WroiZoIM8Z9gateTMxNeqJ7vIzjrG2RhnCdpPAz1B7FU6AIo4heYUkE6/Li'
    b'+p1E5PpXRLz+rBDMymNdEbGiBBCT/2/ZEDlmXKGCltEvouMAjTeAtBX2hQYDYEqxSyjwUPkXsPQS9mZOAvG1tNb1bI1xgnk0'
    b'4fw0Mt23olhjaEjoPnR83iR92Cn12tQBaLBOXZHiQyjZo+nU7LuoJzABMCZqlpy33YFWnXgWI5Je6HUyPv7J335ktArTzjqX'
    b'4QoGnQXrUZtmRt0mcmXA3Lpgv2hPVevzCPdzfgUzoV23cUQcLeSAenHSri/iH7ZyZ3eekAx2mSIAXBpDcD5r+hMIbVRaq1fC'
    b'n2RBx4Cr5eMAEDRQT9WFvZjVdyHQoDxQnTEmoqtNwnYod85sbz9LPV5nobEMX1es4DLot4CS/yCIvyxAxYSSqutFWaIqLs7M'
    b'hJnYODzzKJaKxktmJ+DV3E29OpqCPGcm1PVqp3J5qwy8w4m+FW3AHwi/bmS/K8UIDJS8w/bEZwoPx9lxv6E9pV/tm4a8oztg'
    b'3uHbqv2uqbhO5lCstzG0qOjk6ILz4hJ09pESNTWHFphd6mtcBYgJ2u9dt4pMzDwQXHbD4JQ6zwyWX8jVdtkTogqUCYHIxGz9'
    b'FN8/N3GF0mwhT21QDrF5zw0Q51uo0GXp0jxX5g4ft2CbdIlIX+BB2hnr5JcTATGp6oa7qQlMsjDp62TTHbA7daigVgMO3sdw'
    b'ClBGz/6T1ijOlKZjLugeKsvvtMKfRLn2gzJuSI/qVb+0/HAIqXi6iH/4vE2bFZBQuWNdtU7q1/EK9DuwHrRLkYmC1nTh9iE+'
    b'1RFfl6W80aLywNYFTD/FUyOrAfYsRzzofeQ/3rsDsO7o0ZK7OwVLgEpEMeIMTSFflCqpsKJ6CICSoJ8/4Zxop4T6wDedZZs2'
    b'XEbGsOh+iC4vzK7dSS9EicYPkVE2VarLSKRQJ3z8BT3MCwgmwaxt6L8kEqlNctRH894bOYRvG5lEhODP90hGQ9Y5gi6VlnWU'
    b'hIc5jUETilvlWpC/3Zal73Q4DRnlYtvbsZxHHX+s3wp8zZe1v5rhyMG1EUb0Gbn8vq8l023agftqkDJbi4lfSoUWYVHNZrk2'
    b'+amLnii1xHqAxfjVflctcKc0coUORm0S2RfCqNzPx+3J5bwJuGMdNk0hk5NCijSvBtAR4XBY8BTM6+xEDRt2iQ0m1KeCcwes'
    b'zH8xXeIPCKb36vkUmkUIJ2EvBiDXqJVDg/nps7lBp157uFL/Ata9Nal1afP7LiYY7xBM/SLqFFV/zlnvTXono0RAOG3K1TGe'
    b'3sW/ubUpi/RNCBrdRCneX3l4iVottCa5oIhiMlFlK9dGU7yiZVaw+2oea3khRBlWY4WyRLIJeKCbQrqlh+H2GP/SpIe6i5Uf'
    b'yrqpxLyK4rn+NHsvgFhp9mBQ510T2EnbytYnXWxP2KxXe0gk7poe/Ai7LFiGxeDDvbTswwAzrinOS6EfE/zCJzWnhTFRb0LP'
    b'A75f/gm6lVEYhzvUFbLwcF2+BZKihFoRZ5vIXk32QDBznyZMK4E0MWuDtTTmgkZ0Y4TmZoYgja8JZIWMaLfce6mEIKSiB/fp'
    b'Lg07Vi1zEjXuguIvO5o8Hyqj7n/zmL4VA27uzDWsK5RNTMQ3E5aO2pahvPowmfwUffVY0L8jpvYoPGCKfXrDC3dtcnUxbViF'
    b'M41i713ktlWVbrsFyPhM1/HalpHHul/0HaI1xgq6LwYDysCIvUsI+OG4CyS56UJk4rY616Q0ag2qezXE8SVQZjFNtE9SOFv9'
    b'RvH7QpIfaDxx3wasVjtmD3dU0jQFj/FwlLjgRajjlXerYuiyODRQXWLmCnL6V3bTgQzrDn4fVtdWivrJHvNi7g+ezyesFS12'
    b'4bZtTLwh33NQ+o3yJ637Ix/EtNqLwIhucUKRkRLF45IJCnlX3Uf6vI7N+Ocs+/gTfM1UbUYz9gLzLlKninPEfmXiWnqxEwFy'
    b'/qB+fYa4mjRr6k3GLWYSujlRUW/E1EaowCNcZh56KFCXkgQsoHvmYNSFVn6HnwR3ZLIWleTvtOPeWuMpJ2Wsfc3AN0GtadzW'
    b'yKhQPRxQzHjJnY2gBpqhrHzLeRpJeY/RwtZ4vFP5JZxnqFpRLMnMpNiIfBpGhNwlY3AiLRtxInzwKN4ydNNE27d3LR/BevSt'
    b'n9FVrCVo7U0ksHcwCU5eiBsRt47G4Jq5A0VCHQDp+z2xNCJtnioSmdA5Wu8nuft0cBQFt2xqwGDu9wyopG2ZPhU0mqQqsTEJ'
    b'xgPyy/QxrQW3KJVj2Fk4dbV3rzsPFGBrhfhDAnZ4EiDYnCeXNw5X47v54TD1hTSDA4KGI9OSqXGSj4cBW2PAy3RFPm5YBrZ9'
    b'MdSrpbZIdkZsCAY+Q+oYwU2KXtojAG8SpShij+RyPR777Mn6P86Np3oAUgcBQJBqAO4AktYEIaWsi1rJTlGsI8NYjiInRkTq'
    b'GeYZgPlzYce5a3iCoKLBBuFkQB85q/P7ElMQ/57jTZYZdh1ZT5j/wNXsnNpNOyCatXmpII8w/EhpDqKRvuDDDv5SlTLmig3t'
    b'jQ+RSvgwDwmObzQoOKhnL+lpJXqPh9mHrlePXWiVfC/43I0OOdPjlNiXJmc5j0T6NdsaFm1MPRUDNwA8iS4cdQ9D60trGAn6'
    b'K7VUoS3uqlvB5pWWVe/DHu5w2jwPhYBhoHmSwCGa1tiEe300M1A9p5iiRRxb48U9hNkIpP7exzvHIiHocjXcdP77vtWVcK20'
    b'C02yJx2tlUqwyVPtNf4qMeIlZnzeMPUsiEJ2SliUEMasgGZ6IZ7cVhNTDMpIwADzYcocp3pSVuVSjcoxldr4lkvFi6VVPBKZ'
    b'HD7/AMWaSPaEGIZlL9TXpUDLWmB8xfAjLfx8EZWfKjRPe0KtuUbMQqU7oBGYPyUOn7MNe7U0hkZ4cQPjwUKoDdOCrmgEG1fq'
    b'Gf7IgIG0ZVaXvAYAy8S0fbblMKM+giLFPRR5WkD1M/cJAQF3JKYvwI8RAPqh1vD7m4K5MEwX5ngbG2/2GhPYwvcDrNZY5qDC'
    b'+5zNrAUHV9ojwNMemfc0V/zFKu/gyVuJPK/5zdejK+5jh182EoLMjE3vXRCug7Gpd7HzQLR5HB20HC7lbFwiW5Bnon43DU9v'
    b'9D6GYZFKNG+URthtwk/Y/Xmfbw/hXxTY9YEQDc99Hg3BucbTd4WcZPHTugSZyBXyFGlOkF7BbkJZ/seOpn1QvsjWkyxub9cJ'
    b'Ho3EmNRtP2r01TzeFz2uuKg0pD1TVwY+rOqFX0oUkZ+0A2JmFWjEHyV2T0T1+xQrUnMjccUyYwzBcRjgnZaGqqtW2fA2cHgc'
    b'rKyvJeudYpVrF2TGGoa57OGxCB+9LpeD1TpTKU38cSuUB5ijoXnjb0vwI6oTyreSjVxabXni2he2HCJ5A5zRzbTuTT30Yocd'
    b'wlsowHKWH6wIvYLfqpoYC+V79jbdau0TFG4BT2fdolfBiJc0G4n70prJqudAcJODdXAmPBaAi57Wx1OQssVGWlTdARmylLEW'
    b'boyG9CmU7Haw2Lj71X/EMt4MMXfBPDLHw5IX750pFtqz6504pr6HJoQRb7L0ppsqiG7h2iAY1gUYgXTzfse91rGu9+XpmzlG'
    b'lxrSBQUJfn/fO6xtI3xKdtu19Abo1i56PZ2lHDiRzfk51CAWEtdAcqdn7EAV9tM5sW6lexUHqG2Xbl1XD59dQRNXmVhgQnus'
    b'7mTbzBxOO8tEuacEKZ81FuSd13m1Cw+HHePaeYdINOv/nbV8tiBQBIQh8Nf0G5W0PvAhqsWt92K/3MbKcxNQMtk1YBdFDone'
    b'+ZY35tyVXaPgHLXq1zyYQhtKSVe5k1ElbUnHJ5GS+kGIVk2xGQ4iDTVuWjW0vZk/UBKs7dQGie+tDt1Kx/iW3ZdFtd+erafI'
    b'yu0xiuidaG0Bi6G0/oVVFS/0GBbv9U49so1kN9+jt2Wmxcnp3LIkBT12P8bWhXTNDJITvu8NfQ9PioJfEvRKbLw3H/hgVnAV'
    b'qLqJi6i8SFHw5/hARh3j9XltRZ2zBH6YFPLmWNgAXbGl7PmDn7D8xTfOTU2/Ehmks4fn6UfdUrsHNIHvoTNmgOxetITc3lR4'
    b'q8xLbbSdvyV86GV3Jm+/e3dxXnhG6rc5Ha3O25uvaaYf8TXptlbqYcL438eOQpUU52N3OBbvG26NtAYD24cxaMRRsWv0mXOp'
    b'duqdaGhi02Al74zIn3bMt8Uy4/UI7QyWp6q7SpGHA2No2xYmE9G/eiX9PIwBNbAhoVCyH6J4BDeAwCdUaHQonj7OfOEO98CF'
    b'O0DKnuvklRkO27AcZg4m5+6pZDmIzYidrTHSBVrfDan4FYqcD8bTIYL2TvKRUwvpHdXFjD10UzeHwQXGVodvaKJotur7COB8'
    b'7syUyJdaHKiJze0U8R5XIurLu0LmWmJ7A7dIZ0eXVmKIfdmzCx8pMuD0mtIkqIOmsJddHXNACVv3UZ2jBxZ+IlpGrzDj4lHg'
    b'Mj/fa0bVs1VViHhExxj96b0OkCSm1d4tMLL3MMTuC79ta7n6V5JTpJZP6O/camuG/OobhWo/MTB/lZu8AcBBdt8N+9tvbr99'
    b'Rc1qvOcyaMtHKGMm/UhBvAZhBZRTNfOdbBKeG5P9S15whG803P/xOW4A1R4aoLKwrppRJ9rG57h0djdCuM1yHe5lRPq7bZ9S'
    b'GBw6Jd7M3RQzIYrxmnPgzFTgAexb5e0RiIo1s0AhQMZ28KXdVEDbSDBH/ol3jzprISNV1dmXKOWodfGcTSsLQGAh7J50ZahQ'
    b'4MGQe+hxODGwdjn3cu1aWbNRN5EK+VZBeRSciV51PvynLNrY03djY4lKkXcwXorFIefxaw6v3v8olKGtV6RLv6jI3fPumdX6'
    b'hvbtqIL7TUCA63VggXJxxUDAgWFASfYLyX8P4ZzGFeOdVIlXEsDHfCKEgCEY4FYCyH+CwL2uhIEdgtgpVvQhkoQ/aGjOeQ12'
    b'JlP8BFw/bNNOd2nUBm+aTMkIkvhmtcX86rBnKdfXqnLyzkwm146Ec2eiG8fMf6WJX/4GypWyrU4XqJPQQB4CbMtXR51JI7sG'
    b'h9djTtvXk5qPoFAG7+FhBSVnCsj8Nr2dxtSNspubFA5YIdcJmKKGP5Pdmq8mrw13GYchvBQkqayAayZ3UfHkWxd6MTQGHMrU'
    b'XJDWwRsusmUByauHDRGPdkIPRTeucvtqb/nyB1fOQgLST/CptGx8OeStUOWU6G6mo7qdLWLmh1cIcAoZ1d+WswQYvCmjVMJj'
    b'DAO1E1tiyjKqhYR9IP3F+mgdUaNST4aIvH5yTESmA7IJf5MBeigPsXp8cRZpx2+ALLSVyPzMuW+Agw2jtsRDERNpnFso5vks'
    b'6DNkX17hm73uLUIOLPRDUmAC3aHh+cgi0FuVFLFI9Dg5f4CZkIazwXCXyFBYXbLdruhZsIXQuAst8y+Lnkh8vHdVs+99WqVC'
    b'jHoAmM4pUa96KNiRkheLz38r8s1Nh0Cr8dAQ73+qg8RixT0E8WpwoKqZAIbHd3Y1nbJhjB49xtGyumsamsfpij+RZxljon9k'
    b'1EhP52qk4kugl07ATdW5oixjHzYm4/w5peXcw25dmCxBUd1Wba9kpJhDCW5uS/bqBBhLLOuzdhdjIwy2+4i9ao7j6z9MgSlr'
    b'cxUm1hlWbO49QwQQukikUPdbVIT7hoP2ZFHfgZ5I+hPbxaM2oeH0ZUnv840/UKGsoI9Jl6huZclUiqeEXEAsWN4agoUPxkml'
    b'j4csOx1ePZmRIr56jNfX6IPzMd5UrtAwyR9v1C8kWBsAbB6rwMwtbnjHtn+X6qnk3KUJ+3h9ZirLm+U7UeqZleRgo/JZvahC'
    b'MaSGIXe9PFFxYqNsZ3q9N3LwvgcHWPVMMQ9/y0MJbsM5ZVMGd9t7gIwn2ITxiH60RnbwtAc6s6Aty2JXoUOijzyWml5Zv2O5'
    b'SQ+vYpinXBe+IfoFr6FAbz/AQwyoABZmr6+ZJTPe9u8hsTwL52vKQkd1i5+kURfyFzR6npTw64x2fjxELbrKFTFnOJwpBZk8'
    b'fVd51tLcjbJAbx6lGUfHDKyXbRElojTXgWI7XPt8ucL3SNHPw6W1Nps3yx3eS0p2le9eYJg0Q8H+dkli3+ZpBhnzmzywuuie'
    b'CC3t95E/K1yMCwsdfzM3W8wgjbJvE86qRwrQ67X68dVNJ8tYutXyDChi+GcA83D7lXv9dGiwd4jyU6IHVFaCjfby1VLv6nTO'
    b'l2ZoRT3PvXIRycB/8H7RjTeHbdFeJpjQD6QS167WWnwm9BJJ1s254A8VvRIVJm3s7+QmkmjZLKRc+c2/ym5mlvd9jtybgYYH'
    b'm2fENenTbemcbQaJc/+3++7w4yo2UIH7yc/7h/KjHs0BelHjvm94QVJJxHKKHH1klzQILRe4wbrJ7oz8HzMRTnkVMTDpu/L6'
    b'JfMkACV/r1som0AAK9rbIAgFNa8dAw/OJLT5cuTIcDGdK0TomNNw6CGzY2Cy9U7cuJGJndM0UGXbDscmh5DTMko9EIypKN9e'
    b'QHZosZ3K28sgSgdy/Wq/ILFMoYD8RqMUkuHCezo9NJjD4JffLa4GDB+r3Yb5m3tcUqf9+bqZSiIoF8s2A/4A8mpQhXKRnpvT'
    b'bR9KWrNNTC7CPayyGnZ/P4PU9w45WrB5HEhEfNyDc1o8e/80siKbQHxCNu/QqEDxub2Yg/2mkUiDakM5nf6TcaaAHUEaGRaw'
    b'hyFXYDHT+60px2g/rBl1jvuFm7nsRwPEMNRNUfrv4zDNWkBT05Ic1Q8/G0YbEvTI4yCaZencNMotD/DuXs56f+zNIk9ZUNiU'
    b'OE0Fz+KcDmDlzdQvsoel6s1FiO8QvpQwbHwzfWOybp/BZPefjVNOKgZHZL1TF3mHwK9EJKzSUBtjWEvgMnWlVJspTSuPh5Hp'
    b'qlzOTSttjT8PPaiZcRRWuutHnEA9VA9Z8WIcUrDGDlt9CP5hRRKyrFviH81845sF7JbAJNaIGDjmvCZQ8e3ltqt5134ipQ2s'
    b'AMRmZHNFLMZaBc0U3bs+gojMd51huOA2ng+87HGV92muctsOeAfm+eE5crxxUh7QNDwdvhI5dJn1sn4HgUOmgcs/WGEleda8'
    b'07iri7DdfgiAhL3UEFCJUgOAYuMStpTQAVz8m1qYzBik1nzwsPMABn6zcKpgT1SpwmeDt7p+4V0SPsYN9l+Q++nBBIbBgBin'
    b'ylTGWHlzipP8RgT8EX4sl41hBxhBjo/Etg+Wfu+WltG6Ix1bU00hZqc0O7Qqk/K8pDi0M76o0UNJsJ6Nt8yotUXDaYZd6PLl'
    b'qx6I+2gvFW2FDVGRjixvF5Dokbi+fJRwlj9JUSdcXR+KIZEFre0w+t4HNkNforhsnsp+6JIUF34I00mvzC12yLnnAd3lMa61'
    b'ilVgq1s0HrKLWQn/KMJlIF8YeWmqIIgK9fmFMBk4Gj50fZor1YEGohuunBznV9XJc6T2TL+SpM5V8jNA+eJCyiJdME21GRP+'
    b'vgYsA9OMJG4MgyUU4228Owv3jhWdMoMq1Y6tyVPuYhh5ZhBsCMalUWxoI0wcCUQYbSDUZUZcDN7HmifSK+Ujo8GNHEEZm/xf'
    b'hziO35xSQGZwUT9ew61Us+9J8qNPwpUcS5rXb5dy+4OFUJJXA61UmswkXlqckCfHnzCbSDhDJ0yWbtXSn17o5kz4Cs+pERg6'
    b'EjGfVKUVrQwQp7YrxFt+y9QlICXX4o2+yAfhD2EgdnMJXZThi2kijf+QXRkLJ6qA8K6o8jMqeZe8lAuIQPfXtd0K1Fsn0esn'
    b'c/qihU1cHeUBrayOcC0BOBiev6/WnF9b8sWOOnnq7gq7W6FTkkd1ZeGMDItwu+kaK/6VAI0078I5doQPa4vzSrI6xeC+IRfG'
    b'UanEkYX4IO95r84D28wqvDLo4SS6WMyEdrANzFEyVmAMhbFEb3gxGSLMp9BC8xb9dpQcTuxeEeNX19ckjw03E/MAkiT53CYj'
    b'qGAJnHk4Hkw/wCpGh83SjXkZfmjFhWn82c9eRgobuG8lfA2bQITloVriobU4w0XAOjue7n5RGEcz2uG4QJMMZ6Ayx2uCJxVC'
    b'JcHfkU2SIzUGJ7fhiHbltNLC39mQXOhNpQNleYtX0PICtPII3jySzYrXusrfwT0Vvzi0w6X42hwIFW1t4lRKc9OVv2FjHW+X'
    b'/rcvXMOKrvLbZsRpgwAV/BJ9/eo+bbOWp/qVM0i4cWHHjIXJcxzbxSWYh4h64ta31qSKZxSdcjZ0GzTPivdes6z2GD3PgVVd'
    b'3hiI4uqGHJiiM6wHgcUK+HM7Dvtmb7146cGFLrODtTjMShJyNh14VEJ+pdXicxEMHhjA1mQIEDMh+EgBmHJjNuEhQbSzQX4t'
    b'F4BdcShsMwRAgqUibUFT20omFXwTHPZGYvGdqvcsOyOMW9SyToSrdyVK0saX6xAT84/rEZC8pmHALSDByAN/VVBIcOLUzZNV'
    b'QMN/JxeGNDL5wCFgN/yiABTDl6oEunbLizr5UGaiGBLK8g8NZWGwql7JXBEYYo8T3eXXdvysYsif8C3xZNyclSuPWXuHXtbC'
    b'0RbagxNaridUeOEo/mMMFRd52AWVehXMegYAcu4L55UDCmMJ96BIQaEd0OEc/trxnZdDuIBrVy2JNUje40WFVcesnQMTD2Kj'
    b'/J8lgjWRvDPt7Ve4krSRr9AsrAF7BH+C0f+ZjubYI5csedClHA2/sarY9zqZTzG3S2mYDkRQbP9fXn3GtGio1/0c+1D0BIkL'
    b'JRQtu/ISXiXHJiZKkBS1ps0LitKC+dF0mSKxG1XEhuLH2Qz86n+FtVwYTRTtj96QTsf2I6YNpSYmnWJTcdb3ifKQ8qVAF2CM'
    b'woevZmATcyDvNr4IfU/HXtezbQ0tKZc2MWj1qRnFr7oHrms5w3hD3yFnWVe6Yj77rlwdEzmmjERYEASneDa57hD8PH09jQZP'
    b'ZGUrywtTmCBodamT+Qc0Cg6Lu2sdoqT4ZyU3/kwiPZWhn2tm/qIb8a04Cq4jJy4vS2FwYHjV3zRm3UbXBqucX+KB2+MrWWF5'
    b'2UQFDz4AJdFh1b5a/vl26tfX+lG8j0TRaE/lnTcD2aZViuoSkzQPhbxfVNrpt6hBlBPZVT0JCD3KY3j+MYJqGsPUBzkCLcCP'
    b'YYVlsb2zWf/SgJ8XVj1gngdxQ5qO+XFVfGxcAAgn4Afg1hD7hbamQG0UW4li9RJWz1yk+IGJXMukAjTvo2VbGXLpi9Z9qRxM'
    b'4rP7Sk8PolEiN1iNw0xR/JkFGXRCvRJbWkh+utxUATgqEveC0f0fXK6rfRLsbIDODJxqKA8798Vx+7tCZXrrGhzqRHLJ3Xfy'
    b'x5VvtcHKSHim2wwrHr597mrJcFQAZJRDAnbduzWRFSgiiq1q+dhe8F+9oQPCBr+eimPts1d719fgpozkC+Gyjh6ZMNWvr3yF'
    b'U45LJyJmE6bg3ACsNx0uv0TRJsDSjloSHMz8CZ9g/14QnDAkFzwjc3ERxgqO9Y7sl5Ljp0Hn5+Z8AjOicXSjgHQTf+wjTRKd'
    b'XVXDaES4ZkKkKk2S7HYntStxSglTCXjbID3tFe8cHdHeT+ZfoOfoZHS7MW1v4/f+ief3laMMLszxHaGCoVFOkT/pJP2Y4ahx'
    b'TcJGsdONJ/dbU09hWQjuKrFqhQKiRb0pe8RwkE3bXRxWffC8SeoYcvslUnn+Aat8470eau7S+2oivzh/5YS134jWZxPEj43x'
    b'WXwbO1MnreLEwVlXqhnKY0gMe8AJK4xk0BdJvIQ1i49sHcGH5S3faX++tuiA2mg9E/b13wGUQbsB1zgt/GoFmppap7qZ1zmq'
    b'UOrl4Bx/Y2YoWRBpO1ZAOulmUP9tatiQxSpX2s5EN+vfP3HkqfJw2g8TnyJ0cXTMXPCY61Z2Uce4FfztYBvxfSKfm3I2pzEw'
    b'/kwp1Ct7xxgLkm8+x7/X6sSrY0RhTtSkuRJfx/Au1yUtIio6kvZz6X+K9DFjVJmFBp3m48LqGKbXkXiRepcI8VpHWpXFWbvx'
    b'TeA5u4s5gUt9LhBiIT3ODph1JikvFsSdPyANLGL2dUoN0kxrRf3CM4HagTLAuMxyhYwv8TEgxnYVdzcmFBrlMiE09zrSlUdO'
    b'GGugoFTpnFNnd5Qyx40T6+WzttdTxiJb0fDfZJO8H6TdNsAuX95Y28Kg7WDemnwJm/Mzpz0LTqh0bM40+5MeN9aodcMbZQgr'
    b'j7zgqL1pFZqzcMZMjXtK5MmZhlCdj1DRHpHfHKUBctCas36/DawQDnI2mCkmIQ2DbOe5/k2VkT9TQXig6gNSBqi/EX7D50Ih'
    b'bnRB74BUquV2BaXAYMF/A6UgNDWijH3MFEswLcKCviLzH+aPaY4uM6CPGIM0+m2FUrZj9u4rhsIHo3k9sG5l9QcwPP6znVm9'
    b'2dQ5uNW9cdpUfJik05ucV7LTj6XEqEcJGlMwy8mP4KUaAvp41UdKdRBVpfDwuPxxdJU3oud3FAO9JR8bGzfn2FyN65+Uyffy'
    b'kkeTlAb9u8bRPuOWsidSu4x013wGKefzlFUIM3RWMxp9/7datcCToxe2KcC+7k4w9boNJHeatSDc4nm0eqtc40FISyN+9p9i'
    b'a1XWGhaaSU9LqZ1fKbvjlZrBMTmQY7DEDUUsYF3H/domOO0Naoi2rcb7D+hVVYgQO7CraVBy7/hHZ+36hhMoBov9vgvQff3g'
    b'JR7WS7TO5imcwejWEEXVwTIUtCvd5qw0IHP8MlnkzAS25FCHt3y6cbctkr/cY+FqtW7JcslQbrSq/rxFhDUCZwj66dNp/BTF'
    b'4UzpbCYVYKamxchXhiJRllyboHgq27B6JgDZDNd61j2Bg+P7Q55LjEEfW6ydUtUGn/nzHK1Pm90sUoe+T5ax86StvuAsyuk6'
    b'nm0YpovvTRwEfEWoOvirgGlq49flDdvy6RJDx/xMwKmt63eKUeLnNpna4kQWgScfczEiYSP86jmHXhM65aQ3vZDbu/6hHC9B'
    b'o7XEtMWfSSRUvTif95YuSO+a3RatdZplJdM3+U4x4c4PMf6s4ibtaInt1JTbpx6n2cPoK2yNHoIRqCYuGxn0r+waPKCOaA5+'
    b'h/h1ojfi5Ice3KfepKoUHQms7KmTZqAW6E7tBBftkTb1EjvqMJbVdKVN97Q+wTBuht8DFptCD3Hl4J0Z2orE2qKXHJiQfpgh'
    b'O2LnoLI6uWyaINxh7OGhqdxA1cvQI4qUr4N5vgkJP8dr5yI9/qBBAG6Q8I5Bf8ZDshKav1j3Tn5LrNjLrJ1rPXnbNUr7PTzA'
    b'pxzia8DUuoBEaJLjLcn/hCRSb8B/ipABZyvokMy7o6QEraNtYBtHqWw3ZWQoxAwYOpT+Y6g9pr03IEbjQ0qPfA++W1LdJStQ'
    b'0DgIRCL6q/9ByQEZEUgT035d5OB/TxJy8RDlrH9WqoG9uVCNLc19KwfqfiRRUrxTwW0ZNVzu+kLFqC1l0uqqVch9spdQvZKF'
    b'XmS8WKuw0Bg1pCM3jpDbo4qUvVHQDG7BZyEO38cq3qPI4x1fzeFEC+adYBGhPKvKwiV+bUKMt/TEfDWDgSNbrxWiGj/jFoMq'
    b'Awc9cLJXmU+4uCyXyB1UEKPYd5MPQ53I/R5iRdn/Hr6YDIBAgZE8LZc6Js4UT+xUSJvvmcuXYzmuYhPaxFBj9c4kc3o8J/ms'
    b'hxUOEbVKSHO5NUgHxSYtqWnTCwK2jKfOcqHD9eS6PZvuvlHmGVZoKArHjIfnGkospISUMgWNG8GmIHg7InJD1mxVTm7xdtjY'
    b'/nXDiFium/LAN5ki1gXlILAK5g2tX20bGVHaSI20jt/iFJMXh30CXJYkb7CRt0FvXdUP+D1myBwwbw/9ru0wVOl/O5M8LcrQ'
    b'JM7iqCF1ES5jpmM+1B6J70zUbT6rf4RaHfHOrtNqxOnSWZ+59fT84sx23DPD13n9mDTV6ZH7Nij6voPc7LghR8vtjRhBgVsV'
    b'O6tdJrO3fT6u5C0njsuwBtNYauVbP9vG82mlPybwkSecEG40WRlbAShitY/FXt7hJxx7KknhyR0+UFRrhjPtWbl+aBG9yTV9'
    b'vxVzPvINnJV9t4tsA69QC/N0tNd8H8PBoF4QxDJfxW7D94F37a8q+vp1G+cDV93kBYr4XBecPSuP2FB9oQEhnCl9JHfwgDo/'
    b'0xW5Ku2DXCf82tlQUxdjR+VW9/WJ7PTc/sOTD94AkC25RyN2rKKoLpsbM/ArBe9aNcHQTRVWwDNcnM7+g/EWMKTESQioPBja'
    b'wP3mfxzCAhJCC5FbwHfZYOTvnh6gls434tJf8z1/84V/PEEY/TS/XfpUtR9Pv1p8vHzpbt/1MHhCPw/Nkn/tmccQ4eeoju+O'
    b'2PGVGIECsNrMoLXvZmnJtW6bVY1/L+vwD4rvFdQ1rxmFvzPMjPrOhhVhvqEIkj/VxbzZvIfL3sYUHbXlEaz/zfW8OjDZyaH3'
    b'MFwWcRpaMEg7kk3N8h9VRad2ZN+1KomtZkVeOMZ9dA8iIvvh/amufv53FzSPjUhI5QdMtPzcQnbocx7nqtSZ5EqeSrokFitC'
    b'POPfFqzmyGBuxprOq3uahaUvs3gsvR6ATAVSEBRnbFTWnPGYqrbHqTqJBzY6XWXLbsEomBHpUuY8uEd9c1FTDokrBKXMouGC'
    b'OOp2X3UcB5sKoCmbzo6DlG3KUP6qNTiOKbidvfyVS2cae4VJ4DnMLRlvTRS4NaJiVYCecxTE6u5ghcbNv6vFpOHui3Oq0ktd'
    b'DychBdBSXtdJtDF+Q+jxIo9peUCH5WLxUsMwk0NZGyHuod8dJxU+DGOX5hRTAmgLUH3Abd5U2PN0Uk4qUmFbblsM+6Wza1wl'
    b'YL6Leqha+8fA2/49/mfK+Z6ZiYfExQeYSvllYBZM08Cn8DnFjyun1tp07dUGuw5LwdYRNHjvkKZR9KQtht2OI8NnRtvlIauS'
    b'KsgPTXaqws58t6rtqNEuEzDS5ca7ZmgjfOM9TXRqQ7JwlZZd3lrGq7lCVhIngjCdzaH+DTn63l2NKJDpwj5iwqC1LYYG0ulF'
    b'VkJ5tQPRU+vXVLqLAkS6ipvyePZZ/FBCadBVS/PtEPvBptqwWH+HHsznIvizWRlg1N1nPvMNfZhHCGnSsn62qWs+WpyEIewf'
    b'eUQ/uhvCtu5RnhV+BfAJHVFId5MVbHOn7p1oBnMB5My94Q2pA8nyR/G91oCbR9G/+uZayXmlcKP7j3k1Bri6ORkYFbapjulO'
    b'tth8tzcH39WAHE/Uho5nkSGDOO0YDuJbWMqKCoT2QcR/VVmHzWT0ICtPVlTZG6fVhAcg8gVDZY0sfvBtx1TtUQz/iyZ0ujHt'
    b'OEeLiF1yWOL3l9cmIq34yCbHxGznrO79N1+u0cGqTxgSZnb/+4JtFalYT8wA8kkX5+5C4faCRrhfpDtY3wy4T886Bq4YhlIH'
    b'OJSRlJKnmfbJkkmd5bckYouQx2721i3uSvPXVa3kG0jRd07fLlbLisRMpWK98JNmy7p1K1uU4GtRpSn+dpURaJdAwHbLV6t6'
    b'sdkux7nzGAQDkFPl1YhXmiCoylJAm+CXqh2I7K9xJI+dDjH2/bEBcNxTU6EbNnOh6oNxA7kJdX5Kt37h0rlppPFF6Yj+Gzw/'
    b'I5PT31ovAPHfJzWuWNvsqQuuaJ26Gkvx6OX8hfI12u2K4zuWlhL3z0PMdCp29UJbIO+MxYGRJma3xTB7Ua5WmA/H18cjEg+h'
    b'/qisTAQUqTmJXscowoYm0Ih+tYRzGUGFKTtblZmVBstzqdwhYxnZkxFif1qdiekqJnHPamoZTcrud37NxLWSJC+3IwXMqdC4'
    b'ei8Zr7XxQHoaJlSxW+6O7tENJFzEfOQEY+ISkNT0JJihKd68MHyIQkMh7sP9q3Xztjb0ZKwEmNPGvPMU6gh49Doba78V9VNB'
    b'LA6oYdCoOtWr3cJpGny7iwnBC3ftHsnWXTelJmhXj5fn+tJ/h8vMvBPpKhwjor0bujWUJhp6vTFPbhVHuW5QEALHnbxhlCCm'
    b'hH/kQYgFfTknXYq7XaaOvtUxDJe2KPMbYg78yOrvuXp+YNDM2UaUO2eW3QtG1nm6TFqzgJGqEx+gKq97UD807jx7FzjS+3wW'
    b'HXur5XSfM5XN+WsZBEOHDVhgQ4COzLf0woov1yJYdxlhsfd9lJcfrVe72DDcKtCXrfYePEc++HIp1DPseOG5spyQBJYvSzg9'
    b'Wzin54p4n5zmruf1bsegJhf6tUN8j1C/FDbQ89AyAQ/wbZKPcJgJ32NIHsKBOnJOXox3t7ko67CtTm1ek9Zr6/0xzKgQIV/A'
    b'sRMQZjXdHj4BR5wvvtuzq11ImC8yf1BO1yeMJedBbf8x0oxLWtKR9B6z4TcI4zhW5XMTRB6jwLaLhVFWZNk9YHkhTsCyFOLn'
    b'rwk4WcE3nx91KKU87/97nP67toB8zkIPNe3P6q88pxmg2+nubrRH9MfVcpi1U+kls6HTDgG4umf9fmzw2rnw1cSkp7zo9mnR'
    b'QF1Zc+KXZmBYCi3WeQNfehuqwUveLQDYOkOSosXwnxFxecFdtaq128TfENiOafIxvdoLWFhcz8U/wFenhPQomoX7GrCAYiYc'
    b'+81BtaUYpnduXO23bYEG9aCZJZicXFjFOr1wcs8mf5giXLzpuBxVLaZMXxHZyiRCECdo1NAl3+/r3bh/fC3FOEo8OeZU3sD1'
    b'L3U0yRdZPgpIBt7fzoiJBe1ghU3UGjlDelXyPespQYi+tAmW0qOpwEUmi+vocGuLE9ZpNT+UAyciJGMJuvNLJ77uBfHWYlq7'
    b'c6bZvk/sAaYkkycKuYi7aLXa8bXOGgoiKgn49zbZ48qHeWy1hftcwDjDAJCVBeeukGW2uU7lU4ArSiBOXKp4llnEZeQcXqBj'
    b'g892orLzoLd83acTZxFvZRRN0TVkBqtwGyRmU/e7Sbc4hL7BpivC4h4L/+UiRG17wP7jz5iyTOlsu77KeZ8wm5Xl250lqZpK'
    b'43Q1dZEhFtzvZXInn1xdAG8Lsael1nbIHc+gOfIpc0Wxi+SG2eLmJlBKlZ8PI/2PsUz4z4qTe3vtpU6JtAzftvX+u1M0T4ds'
    b'h3fVv7h1aqzcta4ByOFSELco/+0+CVNsd6Ofc0kLqHvV5v6Qr7axExcZWmt2TBLyEJ6FAAiSWIFu8jPhcehxTbpCpbjFQzmq'
    b'ItHa1I+GTc+z+g0hRZIw4EHJjWDrg9ICM3GBpmYUWhrkmV+2e1Q/2VLclpptNesbcx/VFiHSRw0o4hfTRojA9D7yTAKKnFCM'
    b'inIWn22CB89LuIRK39S3G/ofbG8CIv8eAt0MqbqZv4QyanadQC/UOnx3/6jbZDMNnRRmjbSghIVUYc52uy2yGU1arZibH70F'
    b'3mY87Eg/Ie5HtwX/xLLG9NNzFC8KsT/ATiyNLVm1jtKXckdHl9g5myu/d3FKCfDwVaCAVxCfnaF/eeCvxhS/1nhekKPTDCpy'
    b'VCNN25D/vIkMhb8USbV0Qbwe8Wetc88JUS22qysbcRdQ6U4SEtGUBOx1R7BSNDxdpqDTKZRWBdIpCVyeJoyaMf9aMnvL+gQo'
    b'6pKq6cfBgvPkEQbbne2JkZg1QovhS7BDr3cSxnHeyCPe0AdA8GqU68Wurhiul1rva8m8dU9vBT0CkoRgucjoj4DJmRPyo7bX'
    b'rIU+Md71PeMcH4qMwcPjnBTBK+8FTxYVHLYpaDlHGlCIbEF5TprhGE9xibFGtxbqza6cbZukKDnAXy05sivKDy+w/RcB2ySg'
    b't8M+cVEpMKcL14CGlkfxKQWtmtBmu1roOXiAeiYFtTe31yACAhXCU0tYgfxYErI15Hhf5U3JXYTEEeErSp7zTJe3nRpH5njU'
    b'WzZwlBSEBhck9Z0cPPT+IvcRVI582X7ZA9iOf3dl6DxS3HLb4IQmnAnXQZzaT12KQpT6z1nYbL0hjb1aTPsGuRhwY9vDHw3L'
    b'HRxpSOd8cQePNMIpZMt6HZu0RIkD+GjgCbPxr4bFPM3u4Sfl3UeoojTADrWa1Z1YKvLmcy9iFOhZ6oe0GDxQSh18vT8qZ6RQ'
    b'mTZ0zrSoX/95v7+vQJTlJJAxwpfNbvkuZfYxTtJAhMuqW0rTEJLH5kT96FIx3eml5o5ymcOyca6dQv6m2xm4gQ3vD6nLtO4N'
    b'RYOI5m47TNSsdKU9kgl26F/yR8xRa6ad4N23OZl7BQJqfDbY4OE7L53SUx7sSzYZgU4TrTVNPFLxLJ0g/wSZ7nHfasFIteAN'
    b'OfcxmtBlNl/PEw4cXqvwIDgDizFOg1czKnmdVHYjZe6zxsxCfwXtFPzZb/sBnMfJLkStkx109R010ZgW5PRDWFWnWap/PFaQ'
    b'LWyVCV4VP80Rx8bvWlNSjZXRE7L4XwTF46eODGqYXXtIO3NWV2yfjI8N3IwdEaJyEPp3WgBy3w4+EtjfplhAswDUGs0Novji'
    b'X4WCCcL2MKFaM/sW5xuvgMAuyETHLwHuXiWj7XJGfMZxh883vya6pS8vDpYfoF0cH1K7Jo2Zkbxdhn/WajduO8xmmSlZbTec'
    b'X71I0VyewuOsZvTcZPMAQNP1K0jfiHxmkFyC8XZ4GpbZHdPC7WEWnr6eHk7XHdIE6dw3CftgKFHaCxGxoT0hXeWABJhbRM5q'
    b'aqJNpSTrEQcEqqQy0Qvj+Wmg2cZlhJWwIcA+T/UTMXI/YT3OQU7lkZbFa/TbZE2LPOSqjoL7jnxOR1aHMu4WCh0w2R2JBX/4'
    b'rbh3QLHFhuc00USmCRORVy65QgSme6au9Gk3l+EEJUgs4uv4YZJWSrw5YhnZCE6wb30+RbJl70jWkdeKRxPllRZ6BWke2DAB'
    b'kS/88MNJFidE4YNcy96zp5UlTi6ngQnK+s9upUlSK270z9Ro6DtuydeSZte3zTbWNCmx5O8RS4QrvcWYkZ0Wt3C0ha/hWw5I'
    b'728feeopKGF+0qhDKtjb+t6e0N7P2lMcHz2VdF77LS3uuWZsNu/XYlbM3UP4VopAABtLRf6uj91ed+6rgJCnaCdjTB5IctxN'
    b'5rcwAhXKHdpYtNVk7qGz6hsG7WAVPxiYquy/TPHaBOK8wxvXJKCHoMESb4wAWFp6RLst5RQ6l/WiWjLtiVDSLMRyNiS18G2Z'
    b'85AJXarO/SiSNkLFs2OOQUcuBEVX/XI+e7xg5LZ++wsJaBS5iucvDIdy79cppyHQwxxx6aOpI9LRJeki43bzly/Cl2u+LSK3'
    b'3LFob7tVspFl6/FevILHs5sAxvuy+rWY+DdXzAL5aX9M5VLm0RjrIzsRxrC9+wPFsk5d8bu0zymY96Y0UXII6JDh6zMTVTnD'
    b'qDPcCv7DnkU9rkYZaSYw813MX9Hgcd8idbqYwJsigfNIo12eTzdJsoVCjzxJLUBeb3/7V/yAOeLC+2scIqup2n+5rrU1lwwC'
    b'BoQNk7oYZfM2H5muVtTnk2jEceEbSFYlRr/rxhNP8L6r3xTL36hYoi9vuJvtxwxv5Pt2U/iy5ftrFzucUexzSwAdkMxDh0Ti'
    b'xZfYkkJ6KJn2pOfkFMJwFBHmy5LvWndjlBkrSfFR4fGVLekq764Frs6ZE7vQep4RemaeOkxlXao/E+6eeMfAuVY2S9eIy3iH'
    b'0ftoU9s3m/vh2+WmN8wrC3DZTGQ6bC66Iim9RhNtNV38CBvUgvO6VK6wZmf+lXDapuDNj+YIstP4o1v+Sao8Ms4ZyuJFao6t'
    b'iNgJJV3V71Rm8jNLBTvwgVD0BffS3vcLBLgo1zYWca9DYpZXHxOjtshMDK+nqdX+RS/qjjUpXe6eZ1vADYw5fzgWpAD8eUP5'
    b'S3BFO1XR6ZVN0MXZsWbkKcdOHYCpNQSD9mi/tKZovpGp2Sg7K5MaFOzWUJFeoqbySwkbbPhN96buNOc+EEfIPcaGB/1Yy2dO'
    b'vRqv+vCLnez7cjcGdRWNaVV9nCZWMFnQPEuJQAwBXQAuDcqFQGkjUWUULNrTemgxIWuJ7fI6vjB3SlYdJSu5uMi2e55K8UvB'
    b'6xYgKpA/LH99s9hPXtYxBOw5LFkcgsAjqExP6oyZ7zp5kVy/f2EBv673ATMw2khnm5ZQi+cQ4yUKzK9fR10GOMxaJmUHFY6v'
    b'yrLLjx4cJpUtLOAs/7nqnREX61UoScu4GQJfkrSfvj5ONsfgoxTvsQnaqtU0faGK5qJNB4yGHdbwC1uNEVuIau5FPQNKcBSF'
    b'gvIKFWacdGnlhz/6QRIt68wpqFR7QQ+qqxUJibNfP2odXfXamMUWnhXxzPDV28uySdX7hkJVae34g6v+RVbgDcovw9Ibcfvh'
    b'eSTKaxZ4B6syCUfFJvRuFJl37E6uDAblclphS+I8asiUmurGFmVtwDQhjtPbKsriy+JCb+XxaunVcUZOM9QUfsH8g2BE3Kxz'
    b'oH/wpS9FLC1n90pRBnNNoMpAbuU9cIBrVtrv5tKVf4/sVSgp2e+KmgxdGjjOuBPYWp7PxBCL3h8ysswXmlCY6UFlBr9rehHw'
    b'kBCHi0TRpmZ74iVs96EaRaH8Q0a6Q73DLfbfTO5C+Fv5sxwjjaL9ws0QhJwChbuGUY4X70aPOO2E+lwOhLpGQekydCkB+I8z'
    b'iMPkvoZ17iKgAhuIlf8M7dgi3iQYy5dTDUkFWT36d8fc9QKbQrUlkL06/RgN37wtgfm9Y4XFbZxmhyhGLCZRTUhzW6KlYwmO'
    b'o74Vc86cAFw5MjPUg+nDILD37+0ZADk915r6Z5+zS1nelpXrRmxLlYKwOsyaLn0hVOSPQcNRKsoUXDPju2WpW0l+AC0630eM'
    b'SFoQZ8GV1nqf2mhY3TVX069FdYlt0W8W65+hANEDbBsqqOFe04BTIv50vR793A4enjjft0J+H8yAdj5dGNLioF8fIOj0pBCr'
    b'd6LgriJpCygU5/rmx+Zv4vSUT6d7ZV694y0PDqWHPJmpk1c+lrnelAruMX473wsO5J5Gi+cJMs5ZpGkkHYLpFx+/cchQVuFn'
    b'Bns0jU2MFj2Ygs9KnyWEcN21W0egJdor7wij8VXaiQ51/xabKVdp9dT2eb8ElJhmeLFVblKAUWGbiYdRkQrIHtDfviLhGZlB'
    b'1aMMi8NVx2c5R5PXU8WHu2gvPyyU+pRF8OHwpnQ7oSYhIVY6KzGmzHQhzBik8bkLuWmCVa3hb8g6VanwQIkCK8gngdAO4Tpr'
    b'dKN155mEmT5W9R1QoRiJe748FkmxV3XWOJKyVP+Vv5tq9mxY6tEGLtyy0V+jLVolJMVa9/74MmuUdV3N+pMdXMPTX0ZP4mb3'
    b'bpaKkWEAXgtqu8gReAmElC3D4Rj9iEWLXUg+VKFfINoZMonRg4Lxm2/wT5KeycW/eIOPYCadCeECsput6iAKkdvl4Y3C6ByJ'
    b'DG/sO8YeRRrIZJBzcc9Prkc+/0nGOPtqPOV1SMi3yqYX8PpkqvhtCIldt+bI+92BUksit5uaIcgIQEPOmNe8SrvIv0WG7Ctb'
    b'gbJG4rsrBLzwOIt3GnkJxgsrA/mkh4o4zb9wMx/GQiDZgyLVjRhDn4BxzzaNr2QeVjdQEQ5U/vsXAsw6hKmMPaJOZZl6kWQy'
    b'PLSXzFBDPNZ1GFg00AlyxeugmwxAPIycQsIlfksTTZciWHCS1vm2mq8xCkJGbDO6iizlHlepGZjhiu7RtXCqGP5zg0Dcqfji'
    b'JEiLIlwIkCVYLLjiM4UEHdUJ3AmHDgHXQnNb7IWNjYQJK5x5Dftv4SHNG/TqygHzE6MgUJm+S/7Clt3CqMS3Jxw4W3+qnOp9'
    b'67ADJim6+q3I/+XnnFobsXJdunaPXNzjUzE0wCCU1tjIBx/EPQwBU+SoT/faHvFvhXXIOXDju4W/aW9gZSi7WXZs6zHqfQE1'
    b'HsP1lATEP0+JVRJvmlZ8KieHiA/ijJIJYM0C944gdJpYQ6aGceXnDPk+x+tWmFp7cPyV9Vk5q0TWgmZqeQILZKogTQm8YQ06'
    b'QHIuLZWmdXWOz8rP0sec1ywoHGROI+8m4/e5gmjLnyy/buWOR2Unty8fdrbrnw0JjEr9nlsn6GXeDXoVIpJVE5ugrwnAQIfv'
    b'gbQGjwLTcssRLz33MejNdqo0n5cYx+Q4dpUNTsW3BKicfpV4EB812Hsc66qFP/CGjkBuQVPCr3CpnzjHnwBoRNkytl3I8gMY'
    b'GQrsZNhy8EjhQ8gl3re8FeQS9xWN8/QAUbTOQqUzuiwF+ghledfzcnu1GQLgo6ATgvp6i0H0oceEZ+uWwzt7FkpOwUGO8hiZ'
    b'Psipp9KiSyjbzj9kGAaWespl0vNd/agsyyMzhW1lPLXduWkF4OeH4OVZE2+oDK+Pqb97VKE3LTOFOJVpD7fO5UVIQppQvgf4'
    b'lmf5VEA/4cWMepN1/ZeM+QUREogD4RPe1scVPgiX0K2kn8wRCNr3GZzuqOLmuOCbuwzR/ROkexvyFFmefNB7a8GP2WprW26P'
    b'AAAAAHugkV/JNQlmAAHOpQL+0hZiP/kCscRn+wIAAAAABFla',
    validate=True,
)))

WORKSPACE_CONTRACT = 2

FILE_LIMIT = 64 * 1024 * 1024

COUNT_LIMIT = 12_000

MARKER = ".gitlab-workspace/tool-manifests/workflow-kit.json"

BEGIN = "<!-- gitlab-workspace-kit:managed:start -->"

END = "<!-- gitlab-workspace-kit:managed:end -->"

WIKI_BEGIN = "<!-- codebase-wiki:managed:start -->"

WIKI_END = "<!-- codebase-wiki:managed:end -->"

LEGACY_MARKERS = ('.gitlab-workspace/tool-manifests/codebase-wiki.json', '.gitlab-workspace/tool-manifests/merge-reviewer.json')

UPSTREAM = {'bmad-method': {'asset': 'bmad-method-7.2.0-codex.zip',
                 'repository': 'bmad-code-org/BMAD-METHOD',
                 'root': 'bmad-method-7.2.0-codex',
                 'sha256': '49b2c98dce5c8c112c75b1539781b5a4e7749aac16621f7b37152906c39f7c69',
                 'version': '7.2.0'},
 'codebase-wiki': {'asset': 'codebase-llm-wiki-codex.zip',
                   'repository': 'code-base-llm-wiki',
                   'root': 'codebase-llm-wiki-codex-0.8.2',
                   'sha256': '1f647a9cf9b4d9f468438c97a5518ff72e4c01b0a1fb446979e53eff6fea0cfb',
                   'version': '0.8.2'},
 'commit-reviewer': {'asset': 'commit-reviewer-0.1.1.zip',
                     'repository': 'CommitReviewer',
                     'root': '',
                     'sha256': 'd41a756c415b3d41ce4b27f97970e56dabccc5e8415cec04d799886be1bbffce',
                     'version': '0.1.1'},
 'merge-reviewer': {'asset': 'merge-reviewer-0.27.3-candidate-426ad5678054.zip',
                    'repository': 'MergeReviewer',
                    'root': '',
                    'sha256': 'ed37a74a386f538f69e026274a2fc3ca804b3fd121995428999cd5a21f5dca7b',
                    'version': '0.27.3'},
 'release-reviewer': {'asset': 'release-reviewer-0.13.1-candidate-02a3bd756ec7.zip',
                      'minimumVersion': '0.12.0',
                      'payloadSha256': '788e214ce2eecfb95591d822cbd1c6b60995917b51c40e94344b53d31070b1d5',
                      'repository': 'ReleaseReviewer',
                      'root': '',
                      'sha256': '2b498759f114f206afb0e31cf5a3f6b4a353d7674fa87749732a3e1be3bb280a',
                      'version': '0.13.1'}}

TRUSTED_PREDECESSORS = json.loads(decompress(b64decode(
    b'/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj//+JyWxdAD2IiYczn8pxKFZDaZOknoupAJssZ0k0i8DYO5EgNXMYXqkRi0jMdy2v'
    b'tZmp7XeY0GdGHB0MxjBsZRqRwXXAlVQ0O+PTE7OXlte0jndkWlQ3+wmq8A8UUFU4oDbWTpXaKMOb9u2w9VnPeylT3gIXWwlC'
    b'Va+IZEsmGiwQl5E+DpwpTGg/RHG2Xk6DSCUL+cxFXibJ1soe+o4exVAQuQnvnuH8AK8rNuWZbiBCi8yktBAhoRAR/MYh/g6r'
    b'0XXIsdoq2cGF2ZQk2M1QTfY6wuynDKdxuYzq3s9bYKtSB5lGU+nsnA8IEqwU/V00igEli425EvYe8oDY+QBT+zcvUchwXz6T'
    b'V/Fka9Zgh9/fCkf2bp9cq7o7bBWwz1WtiV2P4Zs2Nh3gtOl5pV2gFKoII8vBOePGekSkMzPI/yet8llmubz+OossxwqNRqF9'
    b'OAtjVelBFPp/AEWhLx1el9lwUhU+H+japS75KKga5tCtbRGUKRGh+LIDPjJK7dV0SyuTmoPtNlh4HeNQ1IxPNqYJJzfcuZad'
    b'zWNz9X9yiDurPE+CNORqximLZcysUlDGQPsh5+grF60xKhY5eEh91qbcCfQblhqUAxVRV48ulnxRrJeUN4wMbM36jUWScsaD'
    b'+3ZWK5w2rdpp3MZOoykgwrKGGt5Dch6jH2v3hbvPim7xhXRDah5QT3HJjmzuTwMwfcjmcqZ/iYSs0nvJ5O8ffcxuUnpAz9iQ'
    b'87zmNkeNHXXq1O5Y0gwjUc6H15GMzJPN/TGZjcqIccKzLuZh7qD1nY3q3wIiFX/0y+A5UtT90tGFSHXUoaIwjzSEWd6BQwjE'
    b'IV2ot6Y0V/xyB9ygFHl/okRsxEp+3MThM6HRsd08/vedlQhEF008r/R4M3lA2io9t8SqiVCd/sPmc+GzI01cYLaKc6EWKDwQ'
    b'JIrxlRJCO4du2rg7uCr/ti1whUiZtcf0htTOx8OXIesC5hi1DrBgLUOU6lBrc/I//13s9Wpe6Wy8lWPl9VoHgTv34cax6ZQy'
    b'KVnT9h38f16M+mno//CypiWs0DwbP3gixYa8VGOJ8+FE1MjDGFfS8joTvqz8sonWHerkUSRNsSVfctLVGmOqrBsF0Wu+WdRV'
    b'2jlDidQviWUsLaO1rE+/LvlakOLJt8I0sk8hHzr0GIatL21tvWvO+2jGK64eLZbmhAEWGqFDMXGjROeO6Bbg7Pak10YoAH1G'
    b'5K03mJmL4icTg7/Fr4tKooCJZhAjtaR8qQZJeZFbA9cegj7JhlUTTrPqqND8Wlkon1WNAsTm1YaSZVWbUbYi512Ty2O9e174'
    b'IKx1JUQm2ubsPpq0MgtWOLhTvEkIQPkk5ZfunOW1iWfY/s/939guVqk0t7SHJaHn1dso+03iToGlfWAy793CzTiB28sHIPnp'
    b'/Jgj7HdcNhb0gZGZiCHFsBREXNqhhXab2+01Mh8FHMjH4ozR25PPVXt60Ah/mN7ynNDN/QjcEpG7htuD4uam/t/OYf2kigjA'
    b'90rvcgGvb1NfKopPnuLvaCBVeNgRX0HY44DGQR/Rkh9Ko1lneYjruv/B9vuXrlozJ9pPR2JPn7u+BMFRch8N7nmTfBydx97o'
    b'9dUSaSQDaZYN/lBGAEniltLtlh3M3QlpMMIuE4c8qKFUsyi+fQE9teSSffm6cDWQ64z3P/x+nJYHHAjM2vawRChwLh8ol54O'
    b'4Lbgav6mpJSUYXtZdgp7WviN5GBscs4or02rxY/Or2YL5+Iy3Alb0QHHYk2OWtJbEjLOhQyWY1HJcguExkn78sAzgdGEfqwa'
    b'AL3kLEdKwtMXOoMbmJUqxkbatw8aGSeYhIPOT/CAmcbFfd5aSKQbMLiu4KodAAEXelktq+r6oNS+azqrZ+5CpPTqV+27W2IP'
    b'JDRtfAdwf4Pkx+krHrKxXye5FzphZEwkSzuhPHzMQ/5w3QUrRpzaOvPqKKng46tCVxhGJnXWKsA177FvVSOSUyYITWlTCsCH'
    b'+Gaj/DKqKhBtMM9Tz4OqO8A0SKnKu8KX8m4oStQ7HZKkz0aWleGsP46O3fq8nhKfEfq6s9rCs6hVTy7f2cMkbeM8JhF/ky07'
    b'i6qAYvBXN5hrluT3prgW9+S2EfPw0uzOcFg/AvIzJpHAjmeg3+rwnyprmYZdo8ypUSH6L4+OmdzmA3GgCWSqgOupUvRh5qTJ'
    b'14GlQGilnr0bNyUKz8Vf8kWUnduWRXw8MLh1r3pfQyl8sG0QaXl7FXzhaPu2Rlm8GLjqETug61Uz+28U44sHcAZ5cncv/V8j'
    b'ZwX5z7g/HUWCn57L9TvkB7D8jrzujLppy4XraWSt91QPnEa2B1GJUgCwu7DN2VvNmUuYqhLjfFMYdT5qPCog4iktujYUmxkT'
    b'VZkpBqpvAZQAoEYoK+Tm7FPwWQZkBTxkt+8a5SrX2hl75BXhBOEEoQQoTG7v4NyDrg/WGdikjgPzckPjOb7dW9wjnDD7BvTn'
    b'J6/rI5gs80RE01kbH4YLiycR1ojWoxYzZ7s/XGuvy+j9noZ8yx8DKKhPnvRRgBuqBChmVBs0Cc2h/9qAcwfqwVQIIjDsIIEx'
    b'fTN6n0YB5guy1MQl3qCK67EoPkA42lVkNv96e8SAObNsUCq7AmtHvHqCGp2WNKAhAIGAOXJOItE1+OIZfON2tlbqMuJx238B'
    b'sJ57LZhK7M+VUR3LubXvpCiwSscZD7OVW/sMHfS5kyHnYvHE7wZ4FLMZflqaGtJ3wHzjuPPAT0anBc/2PO+Ja12As2M65DIe'
    b'KX+jw5xiDcgbKxLM/21NhaQGwveahn+yzj3LnTokn0nMaMmO3f639vIhxUv7MwCYIXIuzh0AQFe/G+usFnG6TjHQzm27kHe7'
    b'i9gT8s8hHNxi7DqjXfSTNhyjY3cSorbsUqNUaNLss4mOPd26TUH0SAfmtN4ohQAUrZPkfQIwPKMMRY83h2w0arseaHf2vz8V'
    b'/dlUYWiPQzi6msv7WCJjNPQBEgp9aQYpcO08VtCMNPjoKVgFP0/AFpNqwId0zahUV5VGPo4C0MbGlSMXg2L92c8KQ+5+8fEx'
    b'XPDj43t/arne8YtqJYfuT9z5tTj+FQ7y2Jb7moC7TvcnHmvRuu3oe/M3yHYYieoAl5ZtTks/f8aGxRkyg4/v0Bc0zEY+yx+O'
    b'bFZs/fqNKjeB1+jfnO4+8fhhMww9w2ABEQjd5RbyKXQbHGdhF5sTAd7Ud4hKlCyqCurylmfq5d3fpQNZKHOnnPpivDFUTY9n'
    b'tSgdw00lA7eOAPjvw44oE76pHLqH3TFeTOxIb0ZUoDzHM2PWGd2pnePLGKydYV8aZU85IB1yTsb7Spu6Mqdr3CABgKtAGD2p'
    b'S3PZFMJkCfFXQmNshUWS7jnWSz4DquyX6ds7Oj+RR9gqp/3pdP8TXPRhhCn9Q2DoSc0vqwfJKbomVJ1COb64lU3Sv80Gpc/a'
    b'waMNl5ANg+C2w+iNgVWUXvBzvipqf7mFElY7JkK7XugTzkK7nLKVHnbAbN+H+nXlcMHQqutAcjDW4s8b0tDtnx8pmxR4aJYZ'
    b'Jy806fhry5V0cMsv/im6FWDrQt+bycqwhkPMVflv7wqBoCfXqD7r82K3cJhfmtpxhgNlLZvDHjcfkzKmwE8gzHS6PGiYGuFj'
    b'dlWSoqmnijnA5OjXAftvW2R6qc/u6Rf6ZlAF+LsWWyBia7LIfybD8WVubcQpUUnz2IwbKHw0oTvxj+qvDggz10YHPa0Lw1Ai'
    b'/UFhIHAlAIbGsdz5IGJ3KCMNmijsTPY/SOXjkQKToZAlVZ0oY1pwC31tidZ0QNhw7eErfuyCVnPTwjBsLkXMzfH4xfkAcFxK'
    b'JR4xJNf7LOHXxuSahNPX3ItS/nfgTsP6Khm/nktWDPCic6k04JOqpCHTNsvJ82s+03Iy5UzCvWfaiUAhOtIJpWWpQFpBXHMA'
    b'Rqo7+Oj68pAUVLjoHkXF26Bs9/36YKMXIa0GEjXKiDdBE3mMmklwzKi5AMrB3DXN2BWrkC8EtuNCYaDRWAmNH6X8F60jsfOX'
    b'FkMj1Bs3PWxUBJWE6Wiv7HQhpRkfTokp24TYW/OlUpTJby77NsOOUWtV5VaAHImJLGqGl9u0evxty21nANPDJHPytjRRl4i2'
    b'TQwB5hjNgeu/sgAD0s0eizpLzailUOAh0yaaZESi9/fsXey946nnUl71R5F6Qs4+1tLmDGcCE4P3p8RjSWfAfbz3zY2O+9CE'
    b'U583C2LA7zBr/rBajHnEFK/JymVKL4o2wLISTRuPOEQu9HhDrrpNut0mo3HRxXLLXrCFeBkDHcaOkMahZaMsYn2UKXrxPqgy'
    b'hwjkmTlVq/tnDS88yH2nuVTGqB84Upa/4MJyHv7oYgnuqePm+Ylvs68gnQ8Phv4nMQgQlOan5mgBkgKZFDmBTfeDzFCwL5TJ'
    b'mgIFMOmyuNJ9ti3581/AVyC1s78ws5U7KtbecpsSsFFnHp7vfgOM/Zb5KKDMrElNbr27LmynsgR8wTSQo5P7d0kQJA6UHLL8'
    b'M8PSEw6NlO8YspUSz3iwHkT1AGuAZbXs30HmI1J2uzsRZX8GWX816xTxhhtkCFxL9LRKmusL5cy5hqF4XWxc1X0LuALcs6fR'
    b'Cx+X2LdcdUncCFx63CTgwZEae0XKkcns7HS9XVU+3ZQZqoVtnpBVgH2rQeeLQ6Y3VOvoaPClZO/11Fj5H6kkyjaeAjIY/2Xc'
    b'C1x863H4XzUQfg7/8p6Sx1QKaOWGQsWZePUHToUrEUf4kl/Qw162vhln/N+BAUPOPFagxO3GKWG/zIjkKimV4k1AxrHn5g0j'
    b'fDXbPdc0B2StQiRnOVVi/OpWt78T51r+BqDL+d7NS2Wq+Rhg7Vv66WyC/pldOEN/wJrQrlbv+OW4dmPmWn18BjQfqQshLKWt'
    b'FHdLFY0qJSGgP25YJM+0uL+M1/mWUsP7zJE87ZZFhTgJQz+m6LbB0oCALx2NktWSAG/DiMGogIexlpqofZXbD9UlD4nrRS7Q'
    b'7uGj95xb0yjFgZzljf5OabPrVpp4FevQGyvTokCtKTZtW+yrVWfFggZigjF0r+0W8ghjHy2NovZ6Vcr4V8Fthb8Y2V1MUaan'
    b'j/QONPVa1S7MCF8N7wcWi7o1sYamVwg+Fv6z64MFw74o/5hu9ya5WmHNVeD38NSTSnZPhGpGoz3NPw3CgPRrSAqp15LzAL/U'
    b'o8PGWLrXkIT+8sEMvDKg7TYjblauUM/8L34h9jZXedSQmCwMHEjKlrnAmrZ63BmKiZh1Q2uaOURQvdS4Qv2O8dD6DgG/12lz'
    b'YtFrkr8Ilt+d8GqoNMmo8ZSwKr7SXBFLCSpfZ20hDBm++UEZRC9d1pGN4UFeUlX9aBX9CAFmjeXzim4ck2RQVE5bTy4eeX7L'
    b'TAFGxSfoFyAilH7WtxN/lMCHLMpi+NwGoSVxoZNH0QdZBlYe/TS1OyPoFsEYn5DoIXPszhgH83EPZiUvx3czBXJQK79Fg+O4'
    b'Jkf0+cz6P39TjfOcUUvL1pg6+kZpSXloRpa4X4U6IF4HLWdPgF+lKDYj7gwFTSup8m+Lo57Q8QoK46LGUFhoJcjv556X0Wms'
    b'ciHqe85I3W5NBXC5pvq+YZ1F3Dl/ARxx7vRcg5oF5eWFWCtSyw6POVHLRsMsk/Gf27LqlOVlsszR8N2TDl/ejjN7ZJzfllen'
    b'ydBdBtjjFlAjuECbwxY9IOWxwozViGaaVXcVsSVkqXIKa9+D9IV4+BBa1iF9zqTtHscTXAziLLkQNANBF7QHRmULyxEh0DP0'
    b'RyjeVXkGJT9bw05+LVihMBx8ez18nLIDDFB2eTqki/UeYjXl/pKoE8L17A5VYmAtqiGgLIGepdZmrIJfc/oLAOfeMG4kO9yq'
    b'pGIHnOq8xtMnzOQgUY4cToIcO0mUgHAeKjRL5ocA9TprOzhEMB8NocK5wmd7AsWPMiQ7Ho+Ul+zRJeXhi9qQ+YzEbKTOOBrU'
    b'0yE3nfK5b6R+vNW9Aux5SnTB4Zlsw7r8NWvIxWS7NkZNkiDfwEs36GKDoU/hbNtCQC9iB+8X+nSoI2BYO7MyNf/xFi+xEmCd'
    b'szEoUueqfQ9ARdd4DKlKLwBuGrOQJw2OKhFjv2olw8MADip67ESNX7olcCuZQhaP/8m0kRPB5z9XwGViQHTdYCjYXbq4SEeX'
    b'c0gS9wSTyhNsYtG0MUfoDrSLsAnUHAObNHCNB5//jfOUhrh24KC1OkBp9ovklSar8YwJSHEIevn3WkuI1kWK1Jc2CnSoTniZ'
    b'VvQcVOEgQFReVllB2rYgc7hF23Ky7wouliJJQx91v6+aRGPxhWEPx1CjO7raeezEO1s2KHmSBubD8unTJ3q3AMd0fgYZQB8A'
    b'NDN/7IhSbtEe4wIUq0XtqUaaeQkaS3UfLIk5EKFQPemKrPm/O1HkgqTru7+YxlnDO3C+BM/Qq82ugQywVkCfu4xWVRQe8WmN'
    b'gPM+NzzdTqsvMtW1swBzaW4z0VFZ2euquMv2oPJHeJKATfNQSBZLFvpxUaXcLdlQC8G7fI44wgCF0m7zLLONrN7E0xHoD/pQ'
    b'RcwA7Gj79N6W8lF+Xw3Ppp537bk1ecje/mJsTTcon/Xah9dD3DvmtGa7FTIapdSSWRnIeNuxT24DI+6Zt4svurr3gpfDx+ci'
    b'ycQW+vXj47hBkOavxzwzfoM7jdYZwRv8y318mB5FnS0X0/WYnrp/iBCMlKO93VSCtDYzPlbctjnvZKf5xeTKYtqHKdc3j+IH'
    b'nHHtG7ACOd0pBLMNJI3MVKDYgBzmHYTYs6PitsQSGOdo+KkhOlYq9HjXZ9Jr3L/qMVpIW2KhO7P/APwzaPbFE98C+exI0KKR'
    b'/K3Y/fMy09ZS9TUHhKaxIKvbdXP5EUkfGYHGBF4LpusQWrus3ja1/V7t5tHs9m9gWyDk2QHdJBgax3R87EK7ZE7Yz7XVl9kd'
    b'SPKn06MI5dPYnWC++EUmeMtm5dAVNmJtOVsam7FAj2WfImX52bzpjp2DvwY9QgQYosVYcyp9geov5HZkWGO96dvmQt5248kb'
    b'pVvjDKcUQeQGttFLkcMTzmsHdiTbms5UVdr/sDfwAEkxgnIMxQgoxtGiukMbW2mL+k8cWWB29QYXNRuxJBgWx+REBHElI8QT'
    b'GnIeVzcTUIzWfPD7ATT1b4e2u3AfEeX2gtGFsDAtFJ/IOtI4o1/VHWVIFeT2m47ndpWgNXGtMwy5I2QbtcLDAqbwMdsGUfZP'
    b'v7hKntpXNDCJ6/n7OkQ2fCr6h2EWwnNGtWjb0EQDYLAiPHtFe4MJjAOMmdM1uDL/+v0VqrlVpV1C5zJd35BolphGfhxIK1q9'
    b'49JgwT+6qoLXHFTVsfuEH2G5wjeiQkwWt/qNWTNfXLLlxcwEbKKK1aJu3rRcFpwIBOj3CWhDixk1J2KygSQ2rFB476s4ioN9'
    b'LxdHick9IHlZ4BYipwxc1Z8GB/ZR0xa4SvrVU6S8dLjb2x1n141SyzMPtu0iqxDb6UQnXu5eBHimo6sNnpdPrCTs2fKa3431'
    b'PnwivAaVWbQmOd3Hp9JoI+SvZum4/z1j8+/E9MWJC5cf39EhMNi6R3bmkgCY2LASwVYbNXH5g3PbBPYMSgnXamkyFbyesoX1'
    b'9lCZsTVo2Umo0CHM9VF+91JVd3DhlvaYOpA7PMGQOeNhYdDFhPPWC88GjRbQ1AYa4GlDyTpuKQ8htGRqHK4cyJGVr8aNImc4'
    b'jgTD+eRLWRrQOpP6PMtqIx2yDZRS64Qm7djYpkp2bgnwER34iztPpntQRBYVSncfd09TSMAtq+oOCPaf1Xi/UZwKuPtc/lhV'
    b'+VqWPRPO4h8+bFhNm+O6/dRlzmBH18oFPrB/3KxcqUVWnFgCqaoDgA2RpFzX8DiQRA9TwSdZ9j913kY6FC7PE45SqiHpP4o/'
    b'BUR9QEsPpR5r7C2uE1KyfzL8zYcH73CpCrNLwgMU7paP/+Atola+dDTktHS5B8q4714HN0gEqyWrIs1nOQkaxQow1oy0SsVM'
    b'hfwhIYfzePhEvKPr+jWdVfWQGt3dSVxH7EEZVAzMbJ8RewBLfG0K9qXdQV5d1Oeb/Y7I7OqhYYRVsmJbjFP5sBeK+6PgGw1p'
    b'1oaXSoAVrbQtTh9J6Sprw+5Bd+qROk4/WzgUXCXJp3L2zNkGIZyQD3KfNbilxKcLobILyIRcS6pcqT9IAl+fVxcF2O6y/MoK'
    b'34Va+PFH7YPp1I0W0OTJ2GMhy0iHvd8M91IdMBnvp1BGEvTx9Fghd74kWwFiUIdCrd84qsgCS0Y4y4fZzUyxzK/oxUMu9ZiU'
    b'238/WCsX6XRmRVtOoiFGSz+Qn2em2as8g0jKCrstbU8PLRX5ziv76y+kFx9Yeoe2airQ3myw6grQgZyMnsI644mlGaWqSCRL'
    b'PSyUE7WDk1s3OTBDMPoYBZnzY6Ri7U/1MHCtbBz77nwRUm6RNTHiL4rn5QVwkUhA/XJGnK9ftdJ/p8Dd3n0Y8xu6Pj9FvzM1'
    b'TFyw1fuhr6/pQZkuS5Ei7apPZVnrAm1Ifr8czIO8eWVp4I0pWRAN2jgfmELZ9e2f3soz+gQznKRRskAM3gfhN3CemaVGw8Ic'
    b'IeOgRfzUGLt6PVvceRvHClBLn8cdyLA2XFUdnBnx8cUbaql8VJnBWa2UsNiNq6EmdI0dXj/QAR89Yi6vE7IEGdYufMXS+WMe'
    b'GarRlFa2z//6oRyOMtpIjpv1tb5frEhWhNpkh7R+j4wYiWYPLkclwFjuVKpPgzY2jEvb6GauWVkxD+1VB//mvGSD3C33Wmw+'
    b'ml9hZcUyyPc4YCfrzMtrYlQg0VnYab3r5dgqRxBOyIq1PTjHizQKw0nA9RqBt5zhfLDlkuwDkM+kG28MRXhtMLqoKLL0FGBW'
    b'Z7PfBbeiIU44p4B6GL8/DaG4523WtMrxr8SrSOursDXbR8QiRLJZIc/D0ROzgm3atBLXW7fzyJH1x97eigspU/pU6cPDHWeI'
    b'SrBZuCXAZwEDyif7OsHS+/RFq/ukTPxi4sn4h38lgzE6EsUnJLfzysJmvfKMQhBFx3NLs3iTt6PJLgo5RF0ziJlt6yon2DqG'
    b'yGKEFLYwPSQiAwTAp3HbHly4ApDhBZwUb7BlSJMDRXuG9CwbhwhLdtRLGsrVoT3nrg/fSxW8GnblT8PFpcb2IuAgSYn0yZhG'
    b'n8HwJcKiF92wAL5wdePWBB1/abaVpU+n3Dhy7FnwTGISczi5tG1sXc/L6wp8Z447L+zrdUGW4/XL5iGDgCFXS1jiAHizsIQa'
    b'zni59YUMCD557FCCwlGCPEquNz5b7hjt5TU4CT2mPSPRWFNeABEawZYSrGLXOOybe3EXAtw/N4swsZ2KHZKGBqG7rQf9puuY'
    b'A+ln4nj0CXJ6dlUKqLhXVsRfvJYU0zJsUPX/tPKdXgNX52NgxyP+N8UPNO7kyamLQb0qNxKVnCIYmTfwtRL9jsPbRVoFYhUR'
    b'GaOLUMZfqE9xHcXHljar7qV/Hfi0TphpJI90Y/lD4W4sHoyt37WPGvqgMS5o7j/tLhonE9W6yQwDFO0gogl1WM72jiiPzico'
    b'domAvq/cOoStKCMbLND9JI9WeKAnN+JYUlCxV71c58R+AmAZ4Z0vy4MrowSOgbN93nPU2cVec7hW7Ixm1u5ywv6xqYleZBUV'
    b'mGEIn2zb1ee3/m7bSOmY+La2FWvTJ9pcOO01T+9Ho2lHmM6xXfuBdhwhD8om2XxwF77Lcu1PXQA7RJGmfOOkUgQWdMyqHjYv'
    b'BnZHH4G0HI1H39y094U5VpgwgkDifymf6Yrw9qY0AmI7Wmc7a1bTJBQFioouu8Pt+oBvY8H6OtVWu3ZfRyRj7EuLxF7AB7Cj'
    b'uMm+TbPRjDHOb6MkZ9xsXWLJWjLjpsuMxdk8K/w4Cp5UTd8J+nKM2MDHhnjJblakAsCut5krYJ/WSx0Iled/U1+G4BkrPJZX'
    b'sAsck2u12zzTY27ZjMKFedor6daPEQQyj6kjLO8I+aVePVEjsu8A/jujKg6xHP4vHIDhh4ZhKCDzBNU45kIgmueLCAAmE11t'
    b'pzM17isuHgxhv2VVIYekZSORnmepQ7EsBgxJ+wCw5H68Ct8e8IRUrGHSZ5tYibtZWNP3mqbtTDYuddAIIqD80HUFj9ClAMeI'
    b'e4y+m6Ro0Kx23+9qv/BLD1KCXPcn7Ns44IAZPTuYU3bhdFe2xtkGyMdjJkbwdVAPpJb0Vpi5qjyOdvBYBB535BQal1SqN+qe'
    b'KPmm/49CjLktQ8/W5YdMYGZh9anYGvNiyP3KYYz8PYZytAHsUSpiXfZw2sUZw4RfUc8SG6ZdDTkyPTs0qoqGqN9sL5ISBVFP'
    b'RQa5WoVirtEmMpw9H5dZnWA5kkx98KOkJrHQpG4/QycC7OPPL2BvObqvcrDMX4lw2wNdOJZDqK03RMNwf1vGebUPJvu3KihP'
    b'ROy/8aZrNoMZ8YLOa2RL2eeKeg394c8wrfs4EQtpIosOUPRLZm8tFw/z9egoA4QK4zJrAckkGPUfZzQLVyZMq9kum2l1En3S'
    b'ttCghR7L+SO9xVngQNz3LNQ6wwxAuCAQU5pBzqJpmlOu8ApgT7urTcV1I2X6aprlDG3w6RIXqx0PMy7ZBAhj3ODx8vQK31kx'
    b'vzeTmLZL2QR1Ri9ci626PP0+z22X5X3VEd2AeRtnDeWh4gEOmG3f+WUJsYsOkIGe8yKW5CPvEkg6lJ5kl3soSn3JqWM8UFMH'
    b'JbiVXh55pjRzi0ywsCxX6hMKS7F9E4oJlCIJ6RwkmWdHsRKKE9c8xaL42bRtYCaKsjop+esO0WIx6i2UP67nD2Gth0fbhPRh'
    b'7fHuCVM60gSxjsSRwXNg5gU/uE6RRDo6UTTLiopHuZcZccITLwHjL5r7c6ozC+sRzrwAzx/q1ZLYWc7NRww7LSLyK0bZdNjo'
    b'SVeWNh20/W2hJLKPhmnnzF1gGv53vyOlfhgBg8WLPSEJphTedO+HCsLnnhpYEsvEIM0NdVQK5NQNH/uATgwxUOjTJMNKl+Bw'
    b'KbjE1CinW6byD0PxSeum6qj/AbqwSHviVWz1DCVnIhF0nk0n4nj/4SaXnn0GV8Dyc7uqdknLBbBbCiQnNH8rEgXKYGnXjImz'
    b'8Aketu8F6zaCuvrVhtid/aZjks2s3lULaZOyLU+xvzA7BW6cT4v10IaqsuTpt3V+t1y+jNm6g8srOxT4YL1qcaz76BlY3Rco'
    b'b9krs+L2wSIfNVOZz7S+OMa6yiz8AgQu2Mn69ffKhHBg3XhU4QZ0KDMOC24BoJzdhPOoSwvkgDLoq7+5iKBrX3aU9URC8ate'
    b'soG3ttsYRwuMT2+FKNUE9hyNBq0nJxRPV7ViCuyPbUAokNmyAmp1ptEH5pEo28mdiIaJ/NWST+g3IUKJ1qorQoE/qdMvWxjC'
    b'sbO5DSLcwUTT6aoKL3nX4irPPhOziuA1iTWIIY8NxFD09pXIte6xKdsOQozQk9ql2cuafd7V8/6ltf044xXIMYZb+rE6Vs77'
    b'YURCPfMJcrB9m07osKkm6p5i5kh2WVlsygz4egrPt1Fvk8Xsv76LVGmCfD/B4fTviNidpH6gYz9HYUiPxDNWoUQ39VANyzXk'
    b'goekptj/tvsjIItD2H3f72glj4nMMDmDOpCgr6lR35vRkGtj1PYJvsYR5DYg65x2GAXvVqw8weXV77j8p+np5G6gcdVAYXB5'
    b'd60oh/mk0yHMKlypgkhFt1PO20REaZAlFH1xEnQnC5q00llf1Rf4PP8UVhWgjr6m+j1XqJzShLdYm13MgjHbIA4dcbx9B5hh'
    b'M090nr/i4s1arNr/rYuQ2wa9SiVbnvZOqjZ1nSGNI4BzlnJ8C6sl+BjQg1l5nHL1JT70AmTCvbmAiosuGQAG7nmwxMrbrNfG'
    b'IlfFaJoym2cjJlB8OcV7fdxapkOV/BbsTvX2AJNRMo1OExF01KIHwc/EDQWAUJ9I/ohDyuUb63a+FdeCcd9bjOJacg001Y4W'
    b'nokeB853bQjbp/CtmLh3B5luWMSqiQkSk+RWbuk1me1s/HghAPFTecfzeka6DqtwNTWgk6ucMXM5SeU1Y/tGoR9GjLPLXaII'
    b'XYyy5DiDsB83KJjzf/RpGFUgGDQ3D5RJNdfn55w+RPXzD8TmHewUlE0P19P/2yhRg6qLHS31EyG41D9+WVsWZxGUgMALNLQs'
    b'XJ2rd/feV9RirlczyvU9WeONS7fFrETY09rweRTJUjGxqZBR5VtTw5XVPdkjPF0DkzvibNXWD+d2RZJO7+GlAi0zWNGWMF0H'
    b'qNqdvRn9ZYSfhu+UKW4chwXQKYJ3fHrOsSXKx4NfGNUGXm8LUYPBqzOEjdMHJVN43NWomu2vSR7fggC6P/WkVZ1KRSTq/teK'
    b'nodoB0eOp6FgFZQGN/xZ+5y6SIXMIvqxJgWP4WVI+29PQLyK4IrhspR8RjLQSZ5HOjevt6hYDz+/qJXu2rLVoKYJCsAPMEk2'
    b'zmApg+syEesWu/jaqvaZrY8JIIqxKihVEg3GvpIy2y6jxCUNVQ8i0RoP/64o7pglhFQQgC3TgrHZ6Cx7NUkhpXeQHCIar2Y9'
    b'9gLyGRwt8+dnq6n5ccSA5ytq7pLsNesfMQXmMtGzsuuCUMIjcd2rdDkbjf2hkz091wig4nipxlfbzL6ajXQjEi/rchsKikeV'
    b'9ToMXf5xRYajt+xggBXWFCreTzU2+e3PRFr1HzS1wJRDok7jzsmjXATNgf8bvfzCIiQfsTnVzc6Y4eVG1jczogsE3LoPdNfq'
    b'cDqMxmBlfWUOWEtp3/tTzNTiYNcFmOKe+JC7syUfsz0Ay6A+3aMvq3ID4IT5A/9Ym7WvN0zQm0nfwngTUeaggBTY8LNkFS14'
    b'lzaNg1XG2N43W+TY5tpQ2i7LFgLYhjAvYT20iYC1yN/VAcP/XLXOYpva6Zl/lb0BFw+pNhNOf30fDfR44yk4+kJLezzxyxhX'
    b'vzZD1XWI1nXwILghsAl2xd54ozrMM9iQVO+khcpH3k3eZnNxWzDme8Wjz+O6sY5S6TpDGKdngc+gimHyHSbRu2ieNB5ZQdYm'
    b'q5Wdrodo2syDr78PaOgZzGXXskg8Qe+jW5CY9Futah+11MiqhTGyUu9c0zLyGRnQq7ulPKSn5bXDzCG9jq9FaewP3SCzHos/'
    b'CXPX0cH75cGzWTRiF6Qs9OJFzDxoq7Tk8ZJ+opH6cQisyqFlkhShO5bsL9+YE4kVZqWOrbffjeGqavrBIcOEi//XBRInQ+xO'
    b'1TURSucDJeLAmTn6F5EJWby2N8BlcWcH/DJWsvzb7yi3M8B9QgDBwNc3tR8DSwhUVGgTuI9KbIyYv0tzSuWE2oghsb55Wtlr'
    b'nj+gXdwQtuln9CAz3FHh6GL+4rC9XFsMRvzSwGBYMRld+XIZCTaZpTVp+TphkOJGfFFlLaKtnGUbrOKkbpb3CWG9ezsc/HD5'
    b'bGI7n2ss+6Rx7iUxoVhRx8/s1sMAJ6LyCzizdyRd4EmQKMsUqlAPhCwFkoYVIH0si2i74hRXKYO8nBge0isqDo5aEiQbldjF'
    b'qOj1RzT7mxPHFvli4sZtX+6O3CcUKXr3B0MiK9RHM7EsXZpXZ+J21w6zs8VKYQp3w2rBeUqY331OKQYamwLPzq/da/zDt5vB'
    b'4iPDtF/SANHuUHCtCGFxFFM9BDG+MYLy7ysA1U55WkoblOa/kFChIUw7cBFP2brNAUswL9YdEjd4HozRtq6tx8aV3jEjbeIO'
    b'wuPZJdiqmmhm1OGscTJXO23bDGN7U2w2mjeTRv0TS0mlfJw5O9qrnJk0cpP/TLOvWxxLaYarmo0/7wQU4dcaxZ8sy4K36j7S'
    b'ExSnfAJ8N0WzwVWXXIUifCnsYBSmEvUzbqoe0ORn/fhyO8iTbm1g6hDMHc1XUiXqoWLSWuliouoHokTMjAZ6BD1Ci/eCG4MK'
    b'2g9eGp0LFJcCLEACqM+dXa+u3Hti9te1/MD+rddphJOdK69JtE0CYZeHKCe/XvQ/sIbwD7adWyBxyx5K5kJ9/KCEU9/zar03'
    b'UHxxpORBBBjoTv2CiY+BiC74hf3Il9Al2y2KXDTvFLQAE/mIBR/7gIy4mOu+NP+lKeseuI3ocyiAFebKw1tnLEjqT6J9IDKs'
    b'b2nT71FkPIWyhsf2qWscqoaUTJ1u77DB4/sz1O80u5JVrA1x2SWjCaphhnY5+KSJVEI/gEyk5kBJuwzKpZaS0adSlBM+GnLP'
    b'UyWUPZ2sYS4CjAvrz6C4uZ/5AFjVhvURRRg3PjpIubKg0lueE795MmTNq4ExABWPR2NORrAf+vLKKIw72p4D1/nzqX43GqqC'
    b't+5Zhp32mvbdXSzf9DOPubxvq1HuThWRIWJ5bFbRMnfYyY9AHnIRxroR/tGusexxoVWvMEV4e7ODu1oN/4QjVJsJyLicCamf'
    b'b/l3cqhIdUwwhZaklJ3gSPRTjyDtrr+7p+QGmff0hoMArhWDrguUKsxTHew6FA3RJomJpBmuk70QFfpbPtS3DxDQhAJK1olk'
    b'0JH9RXQPUPq6M1vqhc/4SdqKFK9irv1NpzJrlI6x2qEOdn7bKvMobC4LdADpqzhgpbnI34X4CNVtyu6UJDEnuRbGDFgQv+Tm'
    b'K5WAaFQtM7fdbaAKPsYdh1XOsJuzLN85hSIeB6JouUao7kDZpGFUJ644jd3Xz955mE86gAlul6ZGXBAhgKNEynmWXpXNVr3+'
    b'BZ9GS8r/6pC31seGKva9RhZ0sLCKovMvs1KXrdmCh7Jlgjw/0Rfe2/KABUgRbX/7SdAgbtX51ZAN4HXUSDLA0ZRvRCT00SOP'
    b'qSIE4s6hSKdvavUglEAEIS1psCUUhhwvqZ+qcdur0/42bqh2kxMViBtIU+UN6Dzs29hVGYuGke+Z98RKvrPd3ASUgXJCL+C8'
    b'Ct/DCsC9fHNclhph/i+kEi/D50aaWqkVpeOSDKtrEPYlSQ8ls5o6UbvLaHKjqHb3yhQi2WitsMYDoq4kjaVyO00IipnABSC5'
    b'd1nIKCQ2Dm+VP8BuvJEOSf0K6XoDH2Sjv1RR76ruLf693gJGnIqUgYQZniXkp/yGlJQ3fRgDDXRD7fwBEiTkDRoViW4hs48z'
    b'eSaOj9JXLK9zRHXANzOjERgqE40HHm9tKeBJ76zRA2LKZXSkOK2xXxtjLAtaSeGh2gQYrk2WiAcaDEiUEPDvP6TFH/it1XVQ'
    b'1OftsUxYDRoDEmWPk9qHI4iKaEfyAUo16KIFi8iTVFGHzw/E9rQDzk9XzzLFENNRqhORsqJI9pA90pWXko3zurkHrnOjahsv'
    b'V/aEwcgGxnGt1zq7dSh7ZsC8rHPcAttXDj57+ykzcVmFcLz4zW+2EYOOK2x3h4HKPXSoMWLKagb9N929063KRiGXWR0XYfel'
    b'4ww/7H2x1OhxFLIxU5I85/71vkseiksRrsNEQecIJrPI+ctS4zHs55Z4HOfT5cQzhIwWRQ2y4czib3IkYj2+qKArLr1bVr/X'
    b'Ip+vAFK+YEiLpZ6GtHvvCVsVG4GBHnAnW5qZWw5+E0RcaBZGyoS2lCTND78RUN/tKzWe3b+i93KTps/THh6PwZmlQ7HcU01W'
    b'0paH5UAASdPxiF9OuSp3sD/JfC+dehe2iLDefnOJUvENCq/TEl70ffv2cAvskKcGUiY9QdehZ8TjzPymrF7NKQTlSNR3t31h'
    b'47mRJV/IdS7uleMgOJ8xXJAonBLjxuzGkWxJZ7gyjRDnNW4aNzyRebh7G9Xcuk4ueqNJoXKPnrdWB9nZn8HxsHJltoYvxsdx'
    b'cOf0GPhyyeLV+Crx6i/UYOuQrgEIW1grNEtZnxF2Cp7ZiH9nAgNCGeed0A7O8r6tgDt9pWuplr6F6GcVgXlA74G+jDxllGAY'
    b'3j4QePE80BW+WC4qmWVmBaJRa43jry75kOPRzkxYhRAhrdHTJOIIpZfNbN6sXAhcxXhcYZhcTIa+kkO70CCWTr7mhbMpLah+'
    b'Y1gJGG3fal/zcqhuOiLi2ueQ6pHGfs+vkmAdS658nVwDZGX9O2P9iXLhKO/aNsAfuUSABcsJ1BQSkfz0hFIKDkMRYCMaUuRe'
    b'KL7hMgwUbZYNqoOno0BQwIJ+BGCpLeYCQ82zeRIH7Euq7OH2qWLgNlGTJ0DNyejfUmgmeLHlONtvLBTgVHMtdnQTUnbXsk3N'
    b'RIthawdx2gw8SN5fpCTqo/zNutpbmkOnKEzSGu+nSCZmZKvnzvOr+xA9Zi7AgNdHAcc+0fSZsZEHWL1ycTH6XVuUp67C4/FQ'
    b'VRxhGWedO+bNfNmeBddFotiTk6Bd7tCdOHcIgEnFxYUnZB1InHtANcZfCkXuOEVuw6Tt/J1hKle4oo8FaBKXFsaVWWi7EWLd'
    b'WCAiR/80n6wPw3FrSxQWv91oeLDW8q+dEEQ/JCotwuXZbz3L1ZyQ2SVvwMJO6kn2EYgOGIJJ1PXMQb20n+SNN/xdWgIbYuml'
    b'gKxH2yQ+RuV/0T8M5mFY3Zowbx8Dqvf10ku0KdTx23ExCl1gPzIFlXSDTZ1s3C54OXIBvOVVk3fE6YVTPUraaJ55SusMyWiR'
    b'pETSbY9G6KeiSAI9acsHCwLyLh0nYbVEuY/n0WCP0bccggwqu/sGgeyqVTIREEA97HLgIKzFvB6WpdbugiSYzVCcSN4DO1fT'
    b'Hk1vHqdXKP5zZOL4shXjZldq4S1XlQCGuyU9tZHdSutrOIzRN2cR/fucJOI3EgLe/ojjQSnzj4SSXzqfSeJEwgXzuy8KBWU9'
    b'TBzsliCLjCxDVqC38D2lo+q4FFoaWCrRIeHxTC37uzRHvdAfAAmPCF2fgPmEgOoWwlM6YeUN6RB9EN3BMHZGyqv0S+CzkNhZ'
    b'tJ2HdEEf0aODYbe1rcwWgwHSlctn7E7oov5Up6MomxuNsvYnuN4A0oIHtMwAFSMIF5r88DPtrYVirN4WzENzUaTsSNLm8azL'
    b'yfW4qXcbqKU8ifEa9gGgZroE/WK40RIuSsq7vTU0/J62+3g5tjFFTJ57nuhkp+Xcsb1nB8sOxCuQRFm4uYnI+VGix7jkmC9U'
    b'qVvPoF7fXz0+HuKJ5pAnpNp6yOnC1vikuE/eFTx9QpL4O1mRm+xo4BUNypNiCsl1z3JOFvSkvwgaUxaArs6402QFU9U7xIB6'
    b'wSxxcxNJe1QjAaHQuYSAelg6zWoCuAv1URmyR4gKRtCeuwSzr4aWS/r9tfNWf696sTvp3QLZRoacMHiXkU0SOun6M+136SEp'
    b'shilw19OovMpieszc1rkL1RxHR45WhCwEfCiUl1UpRHHxgeUbat6zF786fpj/3/ZWc3bk6S5XQlw1RZdLI8N41AgZDGQT3gM'
    b'vo/v1Wc10mNhp53RZrqnGmwo1IvAni1KH6DY0avbXyEPYhr0xk5rVi1MHFtQawA4YNpMfHhY85/q2cN4icmTwDhAXvpFxDnD'
    b'MPRtvb6/JQL41xS+wR8PU0LuZBD7ikIeAsd5H+DbV+I24Eb0E/wH3HBpZ6g8GrlMeWRxQJJVeecVDY1a3aTSQLop0evTzKEY'
    b'JONaZQS0JTFA8Zyo2CmVDpgxWti77+AFSx3B20SYCJoeD+cowYY8tcAybGwcCsckEAiFSTaF0GYWa5d2C6XAvx2RVeYp9XQR'
    b'LIDhMkXBgtpgXENnx3n/baxHJ+Od0UZ73t3p02le9fz5MS1llvVCapuJNC5taw+8RqzKNR6/WtyatlbzgPIDSzcRHbU+Kzha'
    b'p2fbMvV6iYLTLQcxFE1hw9FIrfiw614Hjr/Nq+x7BBauzlOFaUeRD2QtBuTnizUL/b8qMGuziY/i+IFK8lFjitCPk3j0PYdD'
    b'm8aQ3fbZCIrgeRNdQMpw87+zrVmgNRYir2AVd/55IWIPp04Zqkkj3fxv+lh7YEDm/SJZVaH0fk91yzaSWBCp9lBSnP//rY5V'
    b'MC9M4yiMIO2p2gO10iT5Q9F+VfQNnQa0MhTtNpy7QSyPGHY42kb3heyUQoSqYIfhPyEh+B59pTT3ZF+BNH3ZqGmw1OrNoUc9'
    b'E8KEiJjmSdYIBC551jDo+eM9Dom607jX1La9Aa+EyKRxQCocgJCAQn/UJkTUerrz4dmm5MROv4iLfQNYyns6Eiye0okJq+Uq'
    b'SL5za6WV9AojCMlCjtlbkp7UovXU4IEXg9OLSYWIYV/9SzywmkRanHoOL3B+L2jMkYCSTEmbztNYQNvazwvmJdHhZSMm1AKr'
    b'yWnlzr9ybNZQgHjScQPWQdj4kpYU/FX8pd/6JImABHUFTPBNpn9xesqOAvCXTOjln0xARio3+t6Fri5yf7UhIaEHD14btJ/I'
    b'dR5Ort4ZRrfifp4t1WSvRdWYtne7aH+PJzWrfla+YaVDSJT0t3NaGg9tbExiUmbqN0/B+niPFDFWajiGgoDF6LC58+FgtXaq'
    b'nlDfqq+ZUaMbyPR40U7My0t0tS24vS9ETjm8Z2uR0ml3IF7tABLK/0Gypaje2PeYoaA/CsIAwUT2cawYvVU1K1SSNghaEqWo'
    b'77ORlghWt6KvYgacqO7WKdetm6tvvaQUNcyL8oQo+A6hw2k3hSaxPkwPUQshT9xjAUxFydT+Ds6u/ceaXk6uPFfFtEKxNJtK'
    b'Cot1oXEeKVyane+2LHdzLH86mbCp0c3nOPJYeJDMvAFUjbowvGJRZPIz8LzZ1ZmXX0JX9xxsJYwKt33nzGPAsrhEiB3gmRmo'
    b'YDfw7lO3bX1Y3NUhpncfra+FgoZ9BonWkd2aa6OyQk3j6mk/fUi1x7u97xe4xjccmILDLsyCMEJH0KNPkf7OvRdfFsOzzWxr'
    b'3bOkuJ8Ayh19dVyzF4rSTsFSjJnvdjweMWwSzLhGxu55UbRZtGZya3IGIe6VwO/gFK4YH2SdvtPzKBxDd9AQJjzsXQoBNrme'
    b'LQII8EJvziahYPc39vKWdP3uAV7YInP0se1s1CGYs+3OTBq3MUpEofimBVTEwHU1bpOv9eRAu0kl+L6GqLMooKYiBuJPAerx'
    b's0T1CMwn4GtqeXO7NQ5G+qPB0yup77gbXbU7G6a1HyQLyqfawEY/Tn5lpCPKN9eSfaXe7M8QgvXuDWfx28SPhH6+OFCa9ZQx'
    b'OGNtsKIGrdR4yVWx5wfkvKX5RDKc34YMJtDpF4m0jxZ4V6wowrqAAz8B/rN/41JbSL6dh060tDaKabFF8uiRQMM6chDEhflU'
    b'mi1J2Nl+M03+5XdBLENAWRaLa+ypgQ7y5tx3KyIpy9QH93idG6cscmR9OCO2VUIqzmpFVwRu1QD0E3ZZBgb3WsCfefc6DK4Q'
    b'd+7+kUDBCFKqxvJENpNden5Fj3tZ8wQ1WB0tKVnZBHu43M7qbojttELYcmS3VhniIy8/ZflXJJXN3vht33+YRod1c1CjJmEx'
    b'QgIIAp9JvkJAQgDQGk32ea060F8iJEjBBnopexxSaNvzaHtt2dLrwr2jEGoxboy1PXl4kTBlqOebAY/1I/4J3uqbk6LSQGgm'
    b'V3+LAQThh/PA0VQif69kkigX+JMVIZOAHIg46d0jwnQuzRk/PcuTsbLvfwbYH5hd/R3cFCfNKUd4c6P2Z3N2uYydrnc7VzR0'
    b'k8+NiUVmuVG7S51ZrtBb7yG3PgThS61AajPSYjjf64Xa0ChkncaGsSzbVt7q/kIaK904gilMLlKbTA7dv9VZkwNcc8Va1aEF'
    b'j707B0yPRZcEZ6Nxuazyx9Ln5coRlBfkbtJT0j9vNSALvNOq6HmZSMbq4CMNX4dIA1DwY/Dt6Io2bqRuY6Fk7P6DsPwSWiXh'
    b'blr8ooCxfhD/PRmUZv7tByMU8Z+ZXsxuGQHsQTxNNmiad3xqh/7e7T7S9Q3IMo39A98CB8eT1DNhypgbkbRjvEYMcF8/+CHr'
    b'Q/KEVbI5Bh7GX00EfC/ii4OzVEn8On2Zdv0QxMMg1JK9acfp1bYq9cHMYya3UBjcdjJWwqMw0upDqvOQAuj+Z+vSsbbTrkmy'
    b'fanjxM+p5c+qlVg09lsCiZnG/HLdWtQcpiCJ01djS9VrXt5Z2QL3x+Gt7rDoqVHaFgIkJ1rowoXUMGmAHkKCmZUc0LHWZ8jr'
    b'8CU3saGChDtvwwdZSjgJxKIA7k0bN3tp5G2HewfkB3Y1jN56v/8UPyUh1QzmKzywMG+odm2gxbucJ6a1eWkj0yEiocR6dS5X'
    b'ZZZjWYNVpsdzuTosy/wbXloYgb5G/L/4xJ2jcjiWCu+8dAHAabVCLCFT46NwdNG3KF7bsceyZ7Uv/KArs6T0nw3sKxmyiJhJ'
    b'sLzZG5Vuy3MwlIM1aiAAZGU8rLOQAeewglYSrpQ+4GOZvJBuZTUK5C5AThzK7zBq6yJIJ1XuE2k2cpF2JXtaIxHsIuHf2p7P'
    b'zQILpgMIYAt7cVJ37ZfwNV88uRtHW6rjOVVqq3JpjNQT1g17XYQohk1HZZUAx3B+CZK0Q8HgtqlYFTLhKxcdDJrP0W+sWg1c'
    b'yL1H1X6AEgCkl0Ufd+0DSD/CwNjpQYN8IydQsIPy0pgbOcwaRdkO+NlVxm5yp7SFjlwChzcPCkp+CIMUIrWXoA2NGoOpsHx0'
    b'ZlsSYzeIcf2hQ+nTHUIcHL1xMg+0xsvLuR4dCL0ETPfk8CqAK9smwNjTd+lsUsUGIv4XXF020lxOz2h+8s1D90pDta3LK4f8'
    b'6R5e4r52y0IZ+MOTWarmmXarQ72A4quyKw5NNWWl8K9x4TYVsko73UZiwJ0G/8HOFofiJqzX9H+j0UJzmUoSG0tpSv5Mv7dz'
    b'xIqlIfXH3EmVzre8dJrSOzUa5/Hcz6/8dziQKxjpWAX7Whhd04v2Vt/vpFf7ZAt5br6/OBV779y722qXuiImgWmgYfDRqP6e'
    b'AsW1AXc0b5vcXaIYADVbtcsZfW1hcxbSgYrQZD1kqvtF6c8WiF0YM9Nx1t5gvINNo4iL7IrU0OMSR98hzh7I3u6vqdL0EsZJ'
    b'DHuJPNQ1hpaxXnJFBFITAeiOx+OAjpaqQoeC4D4m9OGbOeg1uGPghCtrqrsxw2TK+rp1pLZJmdXoBQ5I/t9LxQGcRcS9b4NT'
    b'CgbmkqUwC+lbP8tt9I0Cy/Pf8oN5dIt6Sw0sfdBX4mjDB9FJRmXbLXMvx6IMikC12avT+9YlSJv9q0HHmEMDgv0r/RcmUkCG'
    b'NXdHYiFOnDclsewW4QFZI3kR9D05aiAi4BHwwE0Rj9hTvvbKXxVMyVrO47Qb/wK0AlPt08kMMBdn5BV3OOMVxdAFEntrbOtK'
    b'Es0WDtLjQRkKJovnIwY4LAWnXeazEbYp6Y3RMc2PlzxDx104yUnIWDblaJWhD/AbNiDKB+2nlWoeKP7g9VDtKVf1EMqGDIhE'
    b'QyVG40j9fss+QgIwl+D5cPR31OLC1tD5RqIMQChelTQ63s9U2abdfb9dFQZ2rXeENL/vFOGEHw83AEPFtCHNZDQhq25Jp/JB'
    b'SNT3P66eUkjatXiJJFjXCpLrEp7WEGLP28//XEKceReAWuWOBF6vK6T4tq+0E4cwe5TbCRcTwQoIW3PmgUbmpZIbXecSsA+P'
    b'HvcW0er/Ye87cZ6c7Y48NoUf/YMtNc30FFuj1GWdnnM0zivQW/oK/ebJun3XxAz7+Wp3VO/rdYk2UdWTn3rTG9F9NMDH0PgC'
    b'lGD3wdRv5K/9xW0PzbO3HahzIkbxZ3cP2jI79nF+SVeCUPyqKxkV6iQyydoubzFVQfurU1DX33S6EvYJ42Xgl+WQad/uy8au'
    b'uid+LxxxANhd/JApBkhWUF69aCn8VlcPOXQrxPL7ylAQT+BplgrSunHd5cRDaWOQfdoGLzgGznGUvZ0J/CJdOLPwzo+0oAXT'
    b'0laXpSHel4lH2qA9H1iTMP4fIdvunGcl3qZo/CuHNpinFz6ESzOf+yr5L+2IVmsux9/a5SbfYaw5gyJ7CZ7yJOOP2nC5nYTf'
    b'DQgmDCEeEbbKA6je9fYWAoVVvkLdIHIb2bWSjb3mnXdXgWJHQJRwfrPLh9kKuxb5AuSdFxnP3zN35WqLoxoJGkZtOWVIuEAf'
    b'QYSYOJ4xGtMCUMd5EDifU7riWXfNUXp0YN+IUz6DSwJQVh+B4m9OmRDgV8sDehFqbTjOsEaKCJJDUujWmfEZ5EIilQlahIhs'
    b'fVF0qdVIqU7WWb/HnApk9YApEfJMdj8wU805Jfga1Pp95GmuhzNzHJbiOQZ6kEDQO6Ck9OVyYa5OIqVjhd9vjkdY7PIjfvI4'
    b'MRBUuK/KdjP6+/u1cblhJMnobvjB/XeiZVWCixKd1teYxKsgmjQtWm3TQ3CqE8vO1qgkCaaOxHe/W3JQL+E5cBfZpor/Uq7A'
    b'3U/xUJJlT+A39oZVsV6j5ZVgXaU9oFaSbDBYh36Rf2nE0Rc4W+waahiZkZE36KS0aG3knJcsm4gt5MMPDAD/TfGGDNbvNycb'
    b'KQNY3oov9p1eyzyGxCpR5Xf4rGLNZelNdL8vdH6SYAqcQq7WDEkOqbQPEXYYTl2lIAKPR8UjijwLYru4fY1sdgKfsMVUUMpj'
    b'JUOiLi+6xBKKYaT+4/PqtvW45G9bz+BkSrAR5qZouWukSt6zmazMhyz04PLQIsj87LarZ4t/0DjAaoNsvtwQGIBWna0j5IHp'
    b'43BknK/nYpLYoMTd36KvnzCvV6i3USV5PjT/+pAHeHpnRnK+qhz5U0UJQD0ZqfuO31L66btKyTl2R+KAt0VEJQRTKez4XtLv'
    b'8Zy0GuEXcBNzOlTWoGt3hARWKHD0LGZAKsIYBDzkl6wCIy0hNBqTQ+bP+78rVQ7DGAUzc6VP19xKhnAE7E1s3c7OWKBFEt1z'
    b'/DwXX8AmB470TWR8pEcNTS4hNV/75cKetnxtN4L7BJluMqqL2eh1y94/b/SKMmE7jELPVY1oTj+pJbwqYEpAndoOEL8cUI/v'
    b'TpyNS+UAmhHr5rb+WlUkrNBs5O2FYkIvJpem+x3F/hU9KHz2edTsy7evPj8BejReqyocpzyUPl/+xN91bohJUmY9x23ITMa6'
    b'a5mIaxRaKzvFt5wx3GOUs1CTu78VjioBSfErNfWS1QJ694T7BvpFrT6E+OTa8o7VWNOLqG/kqqvq09DtpnRcr1dqmnSsxcje'
    b'zvzTPzMsGE0kZvL6RW/4aYXSPqQ5Ohl5A0jujBEK6J1S/fuJhwhQ1rwe5YDe6K6WjLTA/AspTM0VbM1+XObJhxvYfZLXfJv0'
    b'hnKRQ1QEQxnvDl/lRY9IpLdJYil8oWBCvm1SvDy3sCKUvYVYr5XD5s4fsDPMEgXsoFn4tDvba1xdm2EFxs4DmUT311nmARgx'
    b'ajnqfaTXkjq3LSaby0pt6ELymZEEoQ5joV3nx88+sLLhTTa+IJG44jxuke1OqjR/YjkwRyd1lZHrUFSCLFNRhIBomCgOU4Lp'
    b'4hUzXKVCNCzEgrV4LykXZq1MEJK4fjBZrvbL73cq5vc5sh2Ugw2rhPcjLM/QiHQe/WTijEgHiqN1Jh5Bmbg7UDjp9ZAFuv2H'
    b'JL5Cu3oPg386y6neIajfiKQ8J3AhxlVf1GXktz8PD/38eDc5whX0UhZ4uAcOH4SoUMla06Y1As5VNA97Vk6MG81LyDkmTYiS'
    b'O1ZDIAmRbO/MZ15g6V0PIytAopCtB0lNjchuVtYUxVlI2HUzAD2ERY03MHw9C6sBXkFWeEqnYYQU1KgpTqNUwqRtRG4PCHe8'
    b'wDbsQmg4IoMxPuYM0WgmGVFEOcSJrX5QpRfULAR13czk2wnRhAULGufrhqV6BafNssnNsumCLcfU6EilXZvfVPeLqNf3xbA8'
    b'COyYGH9gjLQtIfkfdFmQUaYOsAYXNSCQNZdnWxCSms9lxltoibPNjdH/RanR6Ia0GZZgpGR3HtcNh3SjF4GxGioynPKTZoAY'
    b'I0PC3GbnP3V9NAcJyZzY1xlWe3y/yuBtil8mQXP+kheHKDSuPWnoCNVJ4HCDvqYWWTQztRVRmUaISVCh4xpSaWnxoMvQZHd+'
    b'wLTU0cTmA1Y6/YNZ5IMFmxSZ8b8Ba6ujkP/0gvdm9MQWJ+t6UsED5nTYcBq9o2Ew1n1ioZf7YhKaJYm2/7hVaVCHre2kSS+S'
    b'1vKmZzK3VA1Plc9AM/Jf1bHV5Hfpf/mJDywZgPVoWYsiHImKhGvaYXwkml7D+bVWs5EXyjKU56gSYQ80iIm8EDsKaCzNRCBl'
    b'5YdJ4UtHbKodPUzEV45pjbix6Fn3cIFaJ8s9akVs2dMYCQcoF6HX3HB8WiWor5ZrBgw18HSpry5x6d/q/8BoM23I8zxbIsND'
    b'hczyHASmBZdpczH/W+qHd7BGpKhRzDTndRhgL95vEmZ2MgubxqFA6F/G+BUtZMtAeRE3aJu78B5DXNvNWiy2tE2ln6ON2dtH'
    b'FACvvxzGQD43YzBKKvUCUTapMqYF8T061vP/DMhQZ1hy4uD83Ep8yguhkIE7HrzV3a6ifZNjikhBVhasGNudfjLZmo+7UNKb'
    b'KPdaesP3MEZRPVHh73WEADZZLgVJAf5wPD23VWtPh01kTznRjADvz3lc0ddcqkqEmTpCBGWMwiEABSmF2Ehsz2v46cLIe4SD'
    b'tjWLvAY1655E9ITVsnkMEpMk7yPs1h+Y4BkkJii9OWOMgzRjjDHhavzm4L7hxYvvvs5WnZmM8RPXvVgBl05tD9PtdwSgBvdN'
    b'TzKxdJ5h+f/SZAK0+GnhcFYr9JlosbKSGiD/KhIZFnt8nAC39+FUb0u57dDKWbTURsq8nQ46QD0ehk4yMmMa/rwxN1vXOqP1'
    b'bJKDriNV9gkbTps3ucRco55JCq85eeXBaaWr9HsSuMtRqU7NMQUWIOYcDqDtDjbuPvpuk8PvhijWrtdm9oiTURRmFRX4FOql'
    b'6aSPeh2v/27UnAJSosrAB+0SpBy5I943pB/DlAv74tcHuFCVymr0SR+advnD5LoI7Zy5q08oHWCBY85vQ7hKP25NQLbZNzoS'
    b'M2S41lUuw+p2uBekmj/FvOn05LnZdjPyotP54lRXssVB8BQGpnWTTZBJ7O7ft2FfdGWtAcsD+dpZbk98CC5k5bn2iPLtrxY0'
    b'Q9scbWzxf8OvPB/wnvX+80CL5i42N00WmK47O0t49FWJpyyaAjI0qhhXfoZHAxbDzssR3uGuaJUc6iojFoaCbMHX7OCx4c00'
    b'MgTtq/5SakCY5RYZVrxyrwi5DsvPuM1lbPFFEwqihALzyD8Nc89BhyuY2kEHcWpjk0KwCEHv4JdngxDnmyp/n3mYxn2J6GVC'
    b'T0uBRsKmtmRpeTG6Px2l3uuBLZFQxIx1pWc7aFmwGyX3OjaBIhyTZFKix7MixCRHVTTU+BXnFKhj1XFYVB6SkCUDXUTCPb8j'
    b'sBZ4ahTzPO8xD+vazKVm0F71sV27dM3R6Vuhy6R5b/UsWeWC4RZ5igMaJZouHkY/sDbREnXzSZYtk491v9KOS9TEBA5cQOY9'
    b'Q4Lt1djdLTWlZJ9wGNYv3R/fMAiG9gJqbOdn3LCa6hOHZiL50ck5rZGntfiwba4pqlXsDsa0BxeAUGTkUAqubOBXO7NpRBfA'
    b'/kSjDYmosUbbEtmno5PHPkbZ2rd6yvP3K/5OProsOKr/Tpq8UEaDCqMJzvrNdoEEUr+6Kvc+jBv+ZN6+u/6K2ltPD5z4iHtE'
    b'InvuJjdgkDrlmfJVYHGdHPQI+bzVe+UfX+Q/5O4wzBkJ6rOyNs0gv9wEjj8KvL3v1hsOrx3jb3zgWJAB0x8j1oNaFtCYJtVH'
    b'F5Jh7ZIb4urWShNaB1VMFwV3rMg4QLzJxe1PXg8Unr7HJeYy7dQEpGAu6CoDxDNzpV+GDzoeVEelWwQRzfg5UHCGYVkmL9yL'
    b'CnsbTd/0W6ByNEcEvZ39hDIWx9zq07cmuSJ8TwgDURBQ+b7Kee05+O58sztenTnmijVREfeH+uHkZ0y1GyUUF0ykgJeddMOT'
    b'O0C2BEkFi4+yPz2QM8PSQwwZQfAep7NoGyzAyKQh8t6DLu2dcXMZQSZgQ0BDotiaNgDBwqdidCEkWkZuatf1kIh6KKujHv0U'
    b'DItOC7QjgvNU+P8XtThsEcsIXrilKFKuhBpri4E2GVYalkSp496mBVszXIVjK9eayeURRhzkbxAMNMgLHlUnUvlVthaSD1uV'
    b'1VQrFoWnpMWVTTPAC+w+s2rSXZtGBsAqD8/dGRYNeYUXmxmJgYDYnoXjq7Sb6W8ixZIjLQJCgpYkwn1K5uEd8Xf8OocVn+6L'
    b'w8rZffh/4UnyYay/KRe4pSEGY8v/MfcuxmXra4P2MDdOi89/tGIKzW9TEKyngtSH1CqokNH93NiO9wxgkbvPTq7N8OqEix7l'
    b'ZIUYbg0pN4fr0+bxpSeRX2TijQTMsb/1I/P87rzBg8LgHEXzLBwX3fqDOZLdD8hvHakn4teS2ZBK1OYpe5++mxVB3WNEaOId'
    b'mK0UbvahLuEXygxIbxyqo17Xf5i/efUk8qPUBqitc/JSDtMZl828lP8w11QJhsDHCXy8vv+EUjr5NNiCny7S2tB1KohxRvGo'
    b'BfOHLdH7soiUmEGI8u5HsAWREVaCa6Plt1IjqdlcCxJduZ2VDUvZBhTHhDtZHU6r64fUM7YkkkMD73HZCY6xW4MnXdrNbZmw'
    b'1bIs8Hortrdh2jYJi9X+srDrgPLhlb7vE4JevF0z+Kux+RHaphDMxd1yHQhqt5FbGtmuieAigOs4c9Frk4xU8htsjqAWIKbb'
    b'oQe9BV1QPZcHM3h4uwFkjG5cbRBS1nKEDky+xtBxIuRLMy3rBe71kklHthgIhodjLfuVqpxOIPjh3s/A5JSexk9gkH/eT6ia'
    b'yc29akTbJ+xR/h5yr5kB7I6wRLjD8Igvo88W4CKDTmW48eadew7uZ7QvAsuDQL3FgmIr2axII4679+G8HEksi8z5iDHjhkCG'
    b'vW88f7kKkqBobTe18agPSyjSjTP1wbJaCOwVagUH+vFFRQjL1KPvXfa+8zVqR8FzaLJeGTrytFxb5EiD+K9hepZJ6JG+YnEf'
    b'i+jlZAKxhzBELHf0vgMQbPHEfpgDA4iSxG8ESWVBb/ZIG9pTvtgiJF1mXiq7Kpd65WhSsBscbdLXdtbFgZd0mImVcfIpaEW8'
    b'ZLqMMUGbCX7F3GMYp1rmKRxeO0Q0ouJO2yd385Dioqs119VWrQwdzOBXpNimyGgD+8n7IGlYWkfYXJwZ7XjeGz26qiDDPcJg'
    b'gj2u809zs46rC2stUbAoazZbuYC6TwQZb61ANpqOvIaEEqj1hZHAcfBDsT2LK2I7yCx50uncLelwpWasQdSWwMktJY+EDoNF'
    b'Rkq8yO5EfJdpX2UrP1grd/kKUwfuDBf6Ff8ATP0bu38m99G6Z0JxqYxIhCXitlk71n7huQz1KddwtdGGNtWNenmcRk/xSkzT'
    b'o7Se7hNaFERakKNZ+yzQMPAS+BKU9pgZxDYtIUZ9XlD3TI7SBMKyLk3bMiuUtPeQaLUmzGPXWBBp4kdGinNmWCRX8q2InuYL'
    b'ZU7JZxwvRcoKEyEP07o2wJlFYXQZV7dhrbKmUCePBzOO/Q9T1SzzZwh/nhg5ozLoD0MjuruUjP8StcJnxHo+yvZ0tslr9rXp'
    b'eTeXEDDQUHiQJPvTvpViJE0465CkvGRvQsJua94Fv3pj+wzdiTA1vjADX/wbBCQE7ytmAGBU9IbwAu62B5KrAgsQEdEa1cHk'
    b'QTtByeL+ih4xlI9MZ3HxmeuSSTg6m44xP3VkzgSHVQgFHpsGh4q3jJxmdUmqDoHtU8fsdldcS6qey2RIoZaPFiV2URQe7RvF'
    b'ytXeVuu87x4DV+vkCUfoVve1Rwm4+1rqQxhJJaCRdqgXw8aRrDyVVZy9CSO9+BG4Egx4lp3nSeO4PJsRuGHIZjtQs3aHT8bW'
    b'/vd3iFuw9yIspwNGlgDpVlFrnPQtikCv4BhZ/eq3dQMlCCNmsMBwiWivyQ8AlSlkkd54IlXck+WSFUtktl/gx6po7EimN+oJ'
    b'cA0jsfVtWekvtZT+NoWJP8SYfbnBDzsjmrS4SFz+tjmiAaQNUk40BUtJmMNFGy8aaOBJO2wRBJzZwjckh96I7vuxi14RKRY3'
    b'WBXeTZ8b99zL9DL0QIVjEbA8VWTDcVdN+Q7DyGM+Gfp/3j58YugIZl8TTFa3xs6wwpN459tkxrq0hfP0V2tjCFA30pAUYFHp'
    b'71lzGGZYv5ytz3JmxhPLLjrKSYIsF/uB+DpZjhcj5sRTybSwldU3zzXwJX5NGEdhdY90tGvM6BxiwobhwPL8zgKhzud0cwm0'
    b'u32UF2QDwFpC73mU7RYcnHYOLEiCmE3dxt2OmojB3kbNGcl6pRz6z+sJYeiU7AzdWqtMVoE2q3nxRVix0Z/NLtHqeS/zRb0R'
    b'u7WFMiig6v3XLo842Ny9xUJonAthfXyu9ys1NOaeFmkDjy28cerbv9mwzAtUUsANDuIm30+YZzM9nrGcBGxypBN6yxhSDlAF'
    b'Ed928kmXJsri+ZtQCGByU2iBXA0grs/znYouA1tlabp2CM8SDTuZBh+x8OsaK7lne+lKNf6VybDXqf4ToNcvFXeoTqB1tmBw'
    b'v/gO9ykmCRxtmRkV077PrgxOs9UPnaLMKRj6A2lBvLaohcc1XaaHHbnm3Ko+AH9Cpr9Feq/87AzYVr2GVFagTAVCKrcqF+oO'
    b'EV2bKcSC35oh46AOENbd6+9//89jFCtGPSvJ3u5rdowkL4gDt5qG3BKgvmIC+LVfSd2IUQnJHO0rh+Mc30pXcah3Z0sgApsX'
    b'tWRAqbJ0ckLU7RXwWATNViYelHK9O/Ft0zoGw1jmbdt69sb30LltH6ZheCz3Cnh1WJQe43A5b0TABhFp1FqOnCMDHvEEofo7'
    b'FEy0J/luDEJNPsla0YUgMeNJsVzmEuXm6EzOhx3cQL1kMC+4bwn2OhcCPKda5lf9cVGkdZ/ZobxsgplHLCQ5on5pjRcIcg3A'
    b'5Rwxk0GYJGx89GB8UKyjCms3j7C4cOaJqIsNFY6lKbasQj7tFGHJ5XwGu65b9DkQAE5RfjM/i1bnQ43zw7byj4jD3rcA8+Hi'
    b'+UnvfrIBjT2q60S/oADiIK6GdKQMbdV5c/a+QaXzqK8fJNtSxlZXlft83Skb/AfoxuF7J5lnbaZ1ZJgcnivbkDtdwPit3odt'
    b'ff3pAco8LYL3BDaee8jPlvv/zZfFf2nqA1XM9mx1qxrzjjBSoZ1HZKdcv0it8/lfwbTY8m/ccI3iK5s3jzYl+ZKj5FGOAmkF'
    b'L+K7hIj6Wn7KoHNGztpsaUi7UJq4LKyHyosK82x6ihkdDE/h6XeOaJJTdujofrYcO/hsngu+wn6Ugo46Pol1ac2rou3wTbQd'
    b'Waw5hIYeA9s7JZncZaaGxwztE4/x5obyJ+yuIlBayUFiP1oHMKu53AmWpVF6IKEqK/0KHUFXRymNBhAZRVxO1hbME4Hd3GjY'
    b'GMLhTdvuIlQCRrTcEGihMcJQLUyPs06w8ArD0sUOR7fQ8qcu9w+YGApiuQ39JH/qQfv6AnipZW4HkepskJzOcNILgUpBpCA1'
    b'mnIKx8kewAc8bXrK4iDwuDNHvP1f1dUw7DpXm/q4lEdO9IC+QNnmXCczH9lSIp+9YfU0dI4wwdJrjF4GbIYyi47xEcunUQd+'
    b'LLmE5GBUM8oGSB2M+kgzF2v9R3DcyjqaE94ewjmiTQpf9WS8pam0ATets9sveZzBPf4HqPn0OVyBebTZIlHtWudUbJ+cHmbb'
    b'EdK0Wg3TNj/idu4okEcVuGinmcIqDGs4s6/zXrHCpDEJWehiI9KAarbjSeretncc6XePPmwNcWM7FkuV5ZzvUCp65hWP3GH+'
    b'5OzcQnIL64kwD7f5xPGi5Ryct99wya9WfdcBTlA/zKkYWuqnKukXpn4N0UPKlP7FHJHmAMFLZ1jImv3hSWRRHKT+Fccl8h3S'
    b'7fl6zldq82KPcM1W0NZ5JwOAo1aeVNjU0+nb8rJSLauoXFwiugHqjat1C1Sv8SumpK/1cQfX+2TO03/vGJmzctojkRCkffg3'
    b'maydymCmCYqMcDYNoid39epfMUvZeRRhnF6xN/LrOrkX6iNm4gvZUgefcFz0ft0PQeAQheTr46BWX08jWk74kVw1WCAkD86u'
    b'fvd8fv8jYuj6l8srgn2RSdoh/Zq3H3cScrclqD003nMi1NlgLl4EjNculDdH4jbSOqzWhOC7+E+BXj8Yooq/TElDOzYnuuaX'
    b'WpfNPqMH++XJ7gZov+Ap07OkzJUd/BfUaqMhoMnvDOARyhWTQkR9nb/svq3rNPDWk2a+SiFDaaN5TNtHvgAUIRkx1lv2ig+B'
    b'gFSltkORbi9TCxjTy26DoXAmAFLVDlA/0Xou+yhhM8pjZsAMlW1GHHP2OgyRLjpsFH4CyRrS3q2U0hPOdZ8cairzUXrPKBR6'
    b'OhqAF/txSUCreE4TITWBn2Y9yWrZmsD3EU14akVNDVhyPQH6a/weHCC6KmOUit1PNvL4xIMrIMVXeg6e4ll9vhVoiB7M2erg'
    b'O12TtkXw6QmYO43v7FRxo9VhJC52Ybm5AmUJHdzq/iIxtwrmFIQCrB4l6BvAJUvLVLWpSPU8EGJ98Bx8AxNOAunG8rQsvlMh'
    b'HP4Rewd0rX0QsJGUVXm3dOpJombMon4XTmCxE8x+m0jpF5Rg7f3t0wdNHo21igJ7/LHXKGUQ12WVh4Wv63g3J8TO05KFSnY+'
    b'9Mhch4FwayF5RAnKyFQU+YtYYE6MJVYSTP78dLi4/xEfJNUXgk2jHVpuvxYYvHjybcPgZVz2nYUkejjQACbMLU7/C13h5huW'
    b'MXjGz1aIH34v04fDBYf2B/aOnnC1jm9nyfJCUhCNKjBwLmZzr6YUgBiZ1/KBHVPc9Dk88Uf+D2eXxNm0x5fOFN5YFkgtzFxe'
    b'keD+7oJ7h/s8xGXFmL6L3gKEh6V57DOUAkWadOyZGhNnRzimuqwBPiuGzgfsWVlUU+m+IQej8oFqc/4fOJwrRJQ+HBoy/TwM'
    b'VPx25OqcJw3o6VNjNXh0QPSzeGUvIDv8K2FkhSals76GPt2F9ayzks33bXKi7SS5fBM/qbOFaRCpN4Va3eWF30nYEB+ZVmo8'
    b'QY0F0EjQw0vDhIiWl6/AYdDFZTjPcPiH2h4a+WrMv96Ihr+P2mmz+1o7YDl5s4cr/uE2WawaLnCm7oG4yb7UIsh+4PBvmDj5'
    b'p5Bqb7yNr/dXdWzB3LXNM7VBrYTE3Jepexi7DWo1eZIzbhnBi7HTZ2XrKg3AHnkIE6LybBZ69cEtaJBm5X9GPgz4mQWL1s/w'
    b'DULDh/qH4/sZ68JlstcOYwqhmLqCO5+PT5J7E4ZVCjAiwtaeN38IfIVtpdxeu6++kg0ts3HO9cAhaJc9cuIEfVPDR7q6e4BY'
    b'5u3IVMtgnhzARaJ0/yGMXT6O9+JXOPePdcDN4X0+Jg0sB69z4MgSsGcXW7vFSIhwzLcjfLmU/GOqnHT/zYzjzeTTq+gcqEpj'
    b'qkvagtw4PPrCrNacSQY7Kq7xNQJ3pbmE+en3ErtQCPyMsmn0yOEDXr1jPIwMmtjPIAA58DfBv4QSBvF/ozhIF686NO9gN0wm'
    b'OLjnfXlEGtvvM2za3uxo3LEdcpvKT4osja1jDnFkzrPlBjo5gprP9v/QcpwNdWYdwOMDAkQyjPbmzaclefj9eFCElXUMXwC1'
    b'u3ZKAuntuPC0Wl/WI9lpMnxTAFN3Ol6qgtp4sx6SAs4WkGr+UPTWyuoQs4ZHdPAF8UUEwW4xziqqevW26YDIZXpS5ElwF8tT'
    b'+jMXgAXZpM3GNR8iDxBtlAqzNZyvoYAX1z19UMuvSy4PiKVfd+fXkSe8yjFZ2AZylOczKyCR07L2WrOXpS5wXhCWbJMtFqQo'
    b't1QE3s27e2drUEC1h/PxS9wigtX/xeSyVpL7CJPTpc8KYsyPFQChNOzH8erS868KV6gA+vqsDRKvz9jXxFK97WrWHfI0FIcE'
    b'+nY1qOTHEKiybmPePrHFu0ZTpaEk0Zt0CwGo/GyemsiUY/gkSEUFjb/5ejlZFlu4frIi1OkOK0PYKhz03O//OXpv2PaAU8zl'
    b'DxHM1OtlP2CoVTj/jWU+5B2TNLxd5IPFomvxxTxyoEpWuHXfLgjcr8xEKJR3s3qV3SO0u/UeXnWQTNjmCL9tgtu1yLG1VUep'
    b'/E/NdBxF4/oHusnaaejaUeZ5lVXOuSP6swDvSDYBnMnm+gasxqceYBYB7/ye7ORYFaZulbifExed4ITKYKkMeAOUI131GncR'
    b'QfJFwye8nbuK91QPerHojmMi//iUwT4OWJSIMkJHqdX0Vt0uvBs8xD6tSWBm48FXRh8lhYH+TWmdNA5unHGt5ZVA+dcy9U52'
    b'eSZRY9MxEWRHX4pIJjftG7oZ9UA7eES8aI01cptpHTAL3mqoS2jI3NdzTu+6vRdxR4tIvUkrSi/V9yV1fWBtScXIgvovD4tA'
    b'Dicoa+Vjw8p1xXZwwwErM2A+yokCu26GtTpxn5VAzwtP6Yf30eOaqvKG2/wHrvx7qY3b4NqIlKWV0PM+la47CE+LkWyZSUpt'
    b'LM0oi8+z9RfWOMssWyId3jgjWhtrEVX+WBlqNv6aG9Jdr/4NSwB2mdTnHI3ZwxxFdudGuir+DyCe2sY7ROnQD/hXkGhai1Kl'
    b'9b9yfU4wP9IxVfOGCERi2EL6aK6kKcn51FGP+tUDvV3XZY3tgC7sh5QIIzvmskAB1Y0NG+JHWR5FocAt3DbpGdrSHngvi5sA'
    b'6eihOjoh1+n0MbMweweUfI13MgWZSAe/cA2HmY7z+sVW4HND3kPUcaTXzrAnC5YlFZFv0odkuglCuXgXwqsJqAqj2mPWlU1R'
    b'lisGGteN8XZw4kkD9tSvOOMYLfztyJo+mPsAADPIN68qJHEnAVNz6xUHyiqa4Icfu7nwGYGkGzIUvf9oMPTuIi5SfMBc4UYt'
    b'JNdW14lsCAdFYD7tzfy47ZzinpKoVgvZlha2AIGd7GOKl7RzqZULbQdO4EmBLuepc4GDs48nVkpkcb6T/JZaW51B1hoH8yq0'
    b'hs6AxzYxuA3XLxd6lO7ZuOtdxYiFIzraTHjax9lTN7TRuqQXY/cmLR0BqoG2TZRZeFkJMFk8h8LORqVZEnE3NYFnQCpY4QpG'
    b'6yxlYCDTazbPmmrLZraQt4FQL2qjayLk1iK9waasvrrWOapkbqwr8jSEOWLvKK6IhQ4JYAUcj1s+9+VIg+cLT189j9eEdpkD'
    b'/TPZodYeDF0Ktuhyuks6JfFEcqwoJ2vIQLrfHrovhB1fhkUNY5WB56VlylXx6mQM2GxHTWRufZ/Whhks88ylfrvwQSkk8aD6'
    b'ZANHj7NiTWwDYqUL4xF7I1gGoafjPhHW9qGjDz0g47ep10IKRaQSIzMeeYfyUN73GDcyOL7bFqGaEEjHqa6fIB1zhGAk+w/f'
    b'tQ77ncTItPMnuGMsQREsVdWErBT9P0A3MKnvrMaKy7TRuDxQ7DXlXBsGS5w0S/PYtgqlMM7TubR24bBGYXvS5pkKqYLHQJOo'
    b'XXJ87IPGhfcnqHF/cTNSbCcaz2C7tGjVW56jSJ7v/dXZ0AKvTkYhTOlf5mYq7ygnRPj4yDpwoJc27DIjGQ48KnB3CRvrgWmK'
    b'FbW6TUEZiaV+qekJFh7zse98LP+f3DolS+Cx+Z2wCDgX4lGKwg7K/5Ba7LNz0sFRKY2X+qWQlNd4BTY9jjquVEM49i78gofR'
    b'wLbX2Pc+r1fIyW34gbieda9l424XE7yqExxEoc1qZ5bcU+GKoiXEwJCZAUzRNA/SqsWx/mYyns1noDihcNfU/tP9nOLgcuBq'
    b's7Ti8jw/sfbzvhqCuLQ9BwhovIQlCl23M2VTh7glpp1EwVOKBkJkg77BqjzJIvm5BV0gp83Cr/dEK1KXmKbqorx3UAsZfxbx'
    b'reBm+n9O2+u+eXwBd6wlJ3vyTyXhh8S+I4KYXmnQuTTllWeRTKWb4UzTyx8pFNMoMhnJy2YpWeoqkAbAv1Q3e8x9Nw4S7nm5'
    b'Zw9fYEArRkuK3sriBRYlpc6kUqhslLDdTE6QNLFmOIEE0VZ2E+fUQLx5f1Zq1lt3cgYN8yxku/QprjcxcnIrfqvDV3A3O4XV'
    b'8NKDJiORdWUsNVEJsxDJNWqVjPbgI3RV5rR4GOfzE0NAZu4lkWuxK86ycNUKz8xQnXZ3vizApfyN+hGkPgn4LdaBv0mq9+gz'
    b'qzBxHolkje/vZuKawJ+VyQ3SIoOOW0cq2Xjuwop+QRjuavutMg0P23s//NAHSKcBPpX5mWqMzTum+rhYRYQq07mrzVJgytwk'
    b'JmJIAy/IgucgD/buYsAOYpiis+PezOp1c6UAj4fu0pwj41C/ApBFuwwYKvVKM5XZBB4tJd8NkmRkvNmsdZ58h23ghUnxeTFW'
    b'AC2EizKqS1w6buI8vWeh+tCpcLqUwGLTLDC42zBKtcOStQgebGVYdPRt/E1xxfp5IEjtlaljLu+jeAy191zonAXU1JH8EyE/'
    b'er00fxnU8IAV5PYEwKj9Ff4pppB/oX7hBzhfd6v84e/+2Eo/oYsy+Nks1+ag/umLfQnjvpALTjbKm71AKfraBV65KUVeoSCQ'
    b'9D315n0g2meoZlMW6FG5+ZcG2pJ3vsGRMpNEuzjjQ+Vn0PEA5rtadWerj8U1FzZ7J4QdrUzlJByuw9I2/GpHLFvZ//Pitgdy'
    b'DITPrjRYCwbO8QODKuxq7/fb5Tglt7ob3ZaZKBGlYcJTpE67pkT+YHZSBf5eVX6n37oYupOEtSBhtShME/Q4tA0tU6I9libY'
    b'C5apIOhWvkfNa9mUYAeRsJljl7f4bb04shj2UEBMwkyQo6D1EeCHSBredZU8Jd6c+e+2oLeV2IT3QRuPIpwSvpPcavTfgbbM'
    b'ESTakI7MNbp9UuC6ORYZj2u30+aYzV/bp7sXGMQl2YIWalx0JZEGrHT0RPP63gmYPwTNsY/PO0m4/FsZsxQEjx6UZ6tOkx0W'
    b'GVA7nrFVcSKB1TtSs7mNNW6i/csP3z9FTShzDR2eIhqnehnvCASo5CqFeaIx1OI1POfYu2urf3gO0uVo9xfuyQilSfpA+snM'
    b'+sRdGKAs+g1NNrM1GZSYGJ9mbHvG+a6PPKmOIr7tbp33DF4hB6pYhlLq8rc2I6/2y5kLIbujgCpyKesgqdVXDjdUS04ulaQd'
    b'o6vwFK0ckI2Xe77sokPAlUjmahKtG0G0s84JZ2jVQBE2XsQP5lt/U9cecWhc+U9kYUhLarhiqQ8JiVxMUUdj7ZqV6DyTlnMA'
    b'Fy3yIS5x4qPQHYge2qzF6VCE36f2ErAQCqiTUQRl0vutFZrpZCMZVv/uQzXAg7/djqaPLJKLmWoOeubzMnSIyg7RZRWP5LW4'
    b'CUpDksXkaKVKaxaVMU84HyIo5OWJTZZrfEeLGCaK+M57w2xZ0tVGFQ5mSN84k+pMUzPijhftr79QT2Kn+NcMozONxqawHb3A'
    b'gM3NqEBKl/LAs/rowvfkq/SynFwCeHe/jbMb0i6D20EhzWOeLrN9Z+hJs4r83oAEi1k7+xtLra/XP2xMGs63jXgICuW/Fu8i'
    b'VSKBa/ITqOmq8ufBqjwTOB765CjBGjh6BIAdFbQr1DTVG3x6DK5CdYsjiGFlRX7KJ9Dz4QKK1W6i4rYKJxom2DH8/7YcJCb0'
    b'EuLBRZ9I8RV2qV/nenEhWkvb6LQWkiQyKPgrzyXXodLUPBLElDTAKn5zZu6sYwYCNbs81HWJ/qVmj6BFpjjRrVWobnu9Tpo5'
    b'o6XXyyRXZo+Bze7wJ+738mqv8W/PizaAP2mhcXy+BySrXMfN3zp0r1p7H+WWHb+D8ArBv+Enah5OCyxL6Vrlx6XMwCzEKRPt'
    b'l6pvOnzNMR3SoXQ4TXM3H18pd8K/fZgWst6nvF+d1lSq+Zq/ZmGwQHcYvmbzoKMoEjCq8PCdgFjqYhXCg/xzdf56C9A6hRUG'
    b'Wqsybr3w9h8RnHxIh87favZKSMaeJMwwMjMNawQtglbbqq2f8+kAg1tLHNAbNFapQwXWChfX6rwzL5v6ecxJBogz+TpPIvJ0'
    b'8PpPkV2poLm1Y+3cbLhe301bqaR8Kouqctm6jB0cVX3Xo/N0tLAE6VzKGUwxo6dRHDbfjqMqhBxJm6vCXLrorH1TPeGRj/CL'
    b'8h6PyZHmWcvtCs0mZ3QJYPaaNhASvexPBNTjEFSDKqxZEg/xoWUK4OdfU3k5s+IxxV/U7uo9tJwYhr4+UFQKmqInTYT7++SV'
    b'kxtr+Ccmimj84MaeOlxVLj/rMyJqjlPaIEwemiWdCizX/yb2abuLuOD3enlJ5FPhAYFH8oKom+2X4T9+ZeY+3KJ+Ph9vuKU/'
    b'IDZejyl1Z7/xpjjWvw4aBY2QdJ81l8enWtNjZnfyBajhXtIsT2u2LB13fX3mUQLMmKan7FcGDsSPJtaeNjxKitWhHXmcIbis'
    b'Ia6IccXgFxmCnJDjjnshsZspdH1iIaCtGlDwuSNaX5m2rKwRYtgsKLe0BaiMftIoz4WC+y0E/S0fae12BJdJk5+2q/hlVSdT'
    b'lFY41BwPgJEBrYKcZ/ppTRn9eZS3cy7DE6y2SYONsqqOFNenKA9otMHrJeS1fNha1WgGk7H/cehDADnh3/eeGiFs00wXzng8'
    b'mi+70DxTVcnCayYpH4U6p0qhyUGTR0ClUOmFMN0V+m6H+39suqreBcsO8T2pOMlwZHLF4xHpnCj+VOYgcloLYHT7SSu2hczT'
    b'enRgGJZkChNN35CfX82nRmBND3CtouDvk/j5oxFgZzRFqma6+j+Cnq96d7f4YzAaS33mLBqj2eh21Hj8sA+RcOXwQ4ikw4rj'
    b'Vj5ssp+xqhDIUm43tdJ6T4yQ80adMCemumVblOtlTvfXJP2EQ4ht0zWeWsrS0+o1eqSFOM1EmLZMgUNncMsZQI3ld/LnpMyG'
    b'5hP7jWhHsA1unnrDwLYesZMBM4tuSdTy3i9oDbvtdVNYYwFr09+/SZAUu4+A7WJWGDiRfD9GRzyClHRbNuRSYjdhmTE57wMn'
    b'EZUzDt43/7e9uagEh7ysoj07M8VU4m8Loheo6iqBr0J5htW63RapbaUV71L+m2psMcyDbc5vseLuWcWwFbCnzQ5m95LNEgll'
    b'U4WT4KxCZ0qZdejibsurmEoPiN4QR7V9HuNksU37xEZbGg7pb4jkbYo4CsCUlvnK+O+XpOedx6sQND40InzMte7E8mlLtn4j'
    b'kL+SDIiQdxSfhSEVRjaal5LtZTIxQ/Ouo8MvNVOTZKtmOgZX8op7/Vj/wsPMWhm6bCdI2KvGOO2NuwdEcT2dN+vJNQVT2c1P'
    b'sCW5x3CkDDGbVqZv+oSNLFKxfwRKyuwOk0+LbZybexGq1O40PbogDK0vyy9hJMoFgL6mq5DAjvSu3Tm67D3Lh6wRCO8D3/ht'
    b'ai9+EwFANfSlJxZA8ovm4nK42jmGdJ66nLYJnapIR8iVWlu/z2FRpK4/T/hp7os1aMhTTEBiwTDxW5RrVNxskP48TQbwyZUR'
    b'm5aPAMHepdkDMui7CEQx1YUHFAvPOvJwztuuL6WDl/InLp6wXJqLjci4tTFvc+Ak/kClZ0MIwl/+bh3weMpDi44Kv7FKGlNP'
    b'SDQinnts9QlEMBKyIbsjAIPAMoe9qG3pREH2fptyE2TwpuKo2pcEPSRMkSrIEVU+waE+5sMMiRmC5hKZheo2p0UvaFnm6rdX'
    b'5vw8WhLXValAO1N9cKSeKJVJGScEskufA78o4kuFGRRF5H4DvQ2S0Bi0igdWOMOXFOfHZQUxf8QQXj1YpqB6+OiT6MomAQhe'
    b'osvb7aKvdJeoN4WsKlXjSL6/9uJNRWcyPJtY8RwqklF2WeJx2BkKhrCNHDgnL8jTdELSGqTTt0UTunTZPhFT9LokUanQZhYa'
    b'h/6nlp6oGYrMbKjftt9nSr5ClOrCfR/HDHWeh9Mcpn0c6xgYMlO0kYTIcjY/0I7eYGj1GUwMO97WOCsOOz6UnlrSVnItWqG7'
    b'ezvRE2vmhV1klA2gZkQberqBMQNc/3qDUVtMvZqayOQHiMkBd4Q1fw8TVvCGbExrhBwewAvXBlylA0LzrNrAIHYLdcRpjIVF'
    b'uBsHf/yi3BptPW7Wgc9FobOUoYFlvOF4IeWTGTuImGWkEfnIkZMyx3fb/eW7SNeAJswssX/H6s2quLbzr03PiuzUDpBrf2Nd'
    b'Asjiz1vorY8jOA69rV/sMXWhT71hQIbkV4uFBIryoJK7WSJfbOFD7ChSdz0+qIJgnAsW1N4FpCr+iFS438847SKgSgRzhmma'
    b'Td/gHeKoGS7aQUs6Tsxs6snju9+4W8tDgbIMbbzlW3VVaypF6ah4jit2JuUNrVD3PCL6yLKdsU5/y9JulPdDgTotwsMu/DxJ'
    b'TngwVwKYLAWDH2IPncZMR6kb2zz0gV92Z9khPSC+NaHwv08k+H6GtTpDGCShXA3k4MKhtVgT82Dz0vLcK94MYej0p/2u2M5h'
    b'+soKe3QOA1xmVeDDuOPduEgRWTTgfo2Q48FdHVJCNGLUzHt1wwNjBxbTbMkA1W9YosGwJHVpD+vvx6j9bn0+ltaM5NBM5I6c'
    b'sllg1tCg7sbl4kTYGDoQyfrBfJADfGLZYmO4J6XX1MgxIEw8f1upGq26qRMxLXgom00mGpgvzvIgoQoljBe8tO96Z1ZGVJg5'
    b'YBmIlmK/uub0K1tc+T7RaQfzvLhqH4UGE4dI9Lr4pKMadWuI79TymMxV2JVf003JdMVEk0cwWbZtMwP+ckbfEsqm2C45o2pc'
    b'Dj7NIHCBGmejF2RZ3hA8vBSRD0Ruu+XJIjFOheAuPhmM318Yv5RfmxU6hrpQojb5E/UvcMfe0nw3hCdKBxm1+OTBL3O1HJOA'
    b'WSQOxNXzHefyK+IuGlxIbBpH2K6zDxqqJt7Iwho1PYiMT2GQi4mjB9HL5PPts0cBzYcv23xC3rXlMuEFaxTt0xAg8xhH82OT'
    b'FhlY+KwL5QFvwBTa7YCgzUWSrziLhwXR2YEI3QrxkeS8kRCMCSVBJX84iyF5xnJh4/l5udyVebMKz5+rUIGdwo6uyXpTJ/ds'
    b'1T3BbgM70KFO404l5bktTPi2dQJ8QrJwENPH/p/RZ44kR+1OKLuia8aSJLZ7tFCqpU6l1fOXA4vq3JkvSX1+U7PE2+KH8g6U'
    b'WLgsTea7OMOX8v3aMQXVg2vbNPIxaQvr7UwzgNPaPU/DlXkRL8mIXusCPVXYqR463mPbW43dv5TcfZ4bKuhDkOA6wPZDQvJv'
    b'w1iRKGVoh8l9L+yWOXrBF/x1i3rtpMJ9Fl7GmUVs31xjDgAN0W0vaoSlnUQPKwK4vea3yXh7GrNcpFaRFLAPiKEooQ2bCcoW'
    b'LqukCWJOvtlRdwSksk2UJjQs+C0c2cxDgqm+H9KFBmQCYx7RrHJIDY4Jfa4Z3oyxILyARGZz6Bf50XywDEh0KvYn6b8bcoFY'
    b'CAyKrTHRfkjFDaJyfi9Mt5aEbjb/O7HULdOEBXuo7SxhGwQjkmDKeoPTPB7axWqEZHZ65wNKoOrLQ7fznfpuRkdyYfoYK6nn'
    b'vUbNkgUsaPDe3I9nTbQ4z+BiRYncarQaWRRNy9x8DCA92MwdXPny8Bm6meLcfH80MGpVeeNqXaPYUgPGwqVIb/rcCMdPWwzs'
    b'3M9IsYDZgCIcriYKsiv1vg+ctqe/8sIx7buzXdDNohDg6x3Pq6ExT+yOrRFj4akylLBf8zE+ALs10vXw+ce+RXj1dYVVEE5q'
    b'GetAqIUGZRvDwxkn76jYxruZ6IHRHBC22tcKoZ5VxMiweZxlmy+b7BIZ8O0VXZIrXfDsyv7qZ34h6DqTMaUdqGD+Wznp9Y7O'
    b'mSpBovi3Q4w8IF4fW3pL4vIx52lZdgYcklrSOBtHFLrj72d+CYo/nwi6tDsK9V4+D1OFMfgqpSa+lpmMkCUuIZWG/o5PtKKc'
    b'rzZTZgec8KmUMxEycP0rWY92L0Cpum2YY3pLhLP2rKTSjFHseGm1aQvhjjoOMl4BLvc29ht9zUTmsZJE2CP2NRQiqdZxWIw8'
    b'SUdfnB0b3eNVkfLDm3QoBBPrX0/vtXU4aSnO0CLc/Zbhxym5V1FQGz3gTfPo36ZQIjSptzzIsLHr/DEMfh+yU4SMo2EVdSF6'
    b'wxN1x6ePgyYBcnBsP/o145J1Gsb1i20o4QqLNh2Te+L3HGHaQzIREFL5aiTs78gPAYA7fbtwJ1gEqI9Q5CZHii/vXpBvPwK8'
    b'rtA0FEwlO0P85m1IowQvP38IYijkm0mui+tisn4/2S9UHUFNdm5JeFfxxjwJhHBu3l1shAMbCqpuB5DeiqRsux9qAYDUd+4q'
    b'bghzYhs3dPBgbm3dsA6U8soMrjFVf0EViLq7ivbc1L5whvI1skP3ixDX1HBhpIBWIy7tDYeOxCL6tTqs1E/VjXFAsx6dhEg9'
    b'wIx3sFNH6zCIVaohwkb4KO7iLJMYe4ypqpglHTFj6b/UstoDHgPfl8QMMJT7F3CeE1OwdHZZqdTQwjw6puyTpi5OA0xotfrg'
    b'hTM8e5QJ2jWcL8dtyHc+RK6LRpQmG/rEneu+AXi/swH8jvsn+278ubsBXEVD/xBIPeiQxeyquWeMHRXsw37zF7ig+wt6RpRH'
    b'bAHrTjLMmW/kX8eOHB9NRTL+m9gUD9zV1qnE3ocZzXtc9R1UeWGsF0wtlI+edKPlo2fTUNh8G24C+x2Jmok7thyXKcQk9xFU'
    b'SfzBVH0UGOjFOjHJiNQ0QsyXnCtB9g4iw/fI7T32EdJ38JDpzBqoBRnnISDeXft+wnlYytiRbipqSfgGACyjx4SEqAgiENKp'
    b'9gbIiPYu3vRHN1WjhdgH0cS0ykwyKiqUtiihrQL+9PBatY+TSISCJjPh6zIpQ5i7u6/ppT3R15iAl+JMPPdyLhF2WRya1gPV'
    b'CQ++msw0qcCG+iFk/u9ccLOUYMM7A5DsaDyi/RTsOLVytKuneOLuQ3/RTWnT0UD2BSoTLk2fEP8KS9JhV+WEEuoJQQz5o4LR'
    b'txs8MgOH5CLD9SEncc6wqu+yfbybIH5/ZHz8kkaZXlit0qgnXn361H1m5pj28ioAmtOpenH5IgPEbv+P7tZCfgriHbU/5yJ6'
    b'+sdwmTXvuCfLLgJijDwFCCcXjZZCHscvNPsXhHUx5l1a9EZEVjlLgyQeAjhj6feGeIYNRhhNl6jL8sICql4JzuESsAP6DNK6'
    b'pWNRCXCpWk+A0iw2FLmKBmfPdqqWpVtRffwdJZT5je6lHyX0ZulsSvk12NolGi0mcwl2BoxQZrdgLOYJsdrKostxL5uD/vWd'
    b'6A0gSELG+rd0fibrhcrKLZdiDfOOYGQf7zukB26CZyT9kW4ZTDSQTLhMwh3J382pqqUrV2gC2kSB726CKYMsnUmnY+zz+6Nv'
    b'afcB8TKVY8MDvVCCZFMxwejJRLst0S1Z6OUFvv7THCnVRLYyAOBu5U/ZNsMCH7OFndcsG8FuN5T1PTvATeZrXffMgCNoAy1A'
    b'/offEUq0FwzOLVvKZCYCfepEDucGXPIK1lZW5plChtrQcyyIpTp1AoCsXoFIviNwIPFVvC+PIMoNLPPbD0kyq9rjAESS5sO/'
    b'z8Pl+GooABAuNIQqCTJceANKcYeM+Dox/S6DDyxa0RZ1xSDAhtUkwBUSk3AZuNlb6TM3zcHQkaiyPK6WARXAjGJ8W13ggDWg'
    b'DUov4Q7M1xAaEnZbV3A98nE/VoXa8CSSM0roqCHblLxjKd73I3RyFtI6f4sl6FqAqsbkYjtMhzRQh+8Vwl6uXct4qTSW2guj'
    b'xIIHIeK5hfj6Sf6v7dmtHg4vxS+frn4L2hWFaltZsg9CBr0mXp671JPh0X5r8h88ZB3zFIpufsvdLqE5Ykjs79QmN2FwX/3F'
    b'zF4VXzje/kW0sZT/j06wdYnNd8D+946E6Awf5ZZAOZgvRdomTOW/aGN0F/fbjU430DodFG4qyYkciG7QPFt7bmp1nvt0dgqv'
    b'jWcphOjTmWdd7ITIvA3Ekdfponon0LEoWPShurtj5aIGFvSd+rDuF8IFReFIL/1sy0LQI/oDIvAegYiLIvkud25Xd4e1PFX5'
    b'kgAUEJ/Fi/nfdU8z7mx1ldgZOJbrDXhJPyXOdKfiLe33ChwCdk6wuWhcDczP6RQr+L5yhRWFLRj97+3FEz3wJuZ7V5Lzl+vq'
    b'LQmkFaNmmsRhBB8gC1rN4heI9ERQKQK3fAPCN7Yt1TWEQUM5XoJGvwGzkTklJ02Bj2IGKqFZppVQk8E3voDfxyyzg+K++xKl'
    b'p/QodU+fPPNyNaJEEKoBZDpwxUfh1D0aznTkP7XXuC8dKc+yMcgEcTa4wrOikPPEre6ycW+ypETEVx41pFUdhmCCGwX9TUy1'
    b'jTqy3Q/OK1ypVwScbIe4UBpr++y3Mop07rUNFHs0zpeiHW4IT8lSYyFyqMDbnxNb3KhDTlYbE4Yj9PrON3X1CO+5WactOPVE'
    b'3Jr/VLyB8lp3RCB5Hpuxeeg13SQLnxb+PKU23m9DfUGtIbxZevi2TG5M3wLekfcj8FSBbCaIWGK1FfrQcQ0bpSX/doic1JMS'
    b'QNbJ3dD6UsroPFg73RE4+0ByfkNXn+aV3zPLfzQUgvEU1RyD03K54wRzl6pxLtTT4JhB6axWcN2UTSz9/rKn0VyzbB3+oSyE'
    b'EQD7LRdGLKfxmmRLfcuvMmTGajFBF9yClM/R17AioqnTOn0ynIvtXu6/tydfbmzzWm981Lg9OkY6mE+k+qkofnAQ+EFuhlAe'
    b'tanHudOjTT+IsJSvuBdVNmZE8LYS6ccl2A96rene4uwKcZUU3G3XHrTQ8hWzf9xHnfo8lnx5IHMOP357QU+/eWMCeraaB/+U'
    b'/qVziEr0zLILfdBSlr0tezEnrUeTHR5PLDyvqGcl18w0kdk4dKm10u8pG96hSMLk848mVL6t3h5j4iPazRxvjIy7/gfxFNup'
    b'v0Sz1LxbLhRACMQW9ITrcsWtVJG8+dxdtcSxjmrZuarw5sj8VgorcZyFZxVvC/mH/rDDG6eHOQXxlS4r7rY7gVyS/1YUAMSn'
    b'4x/ApaIxFBKEJoDtMzVaDSKbJoM343/Ogyln6ilI+eOxZ5OF7xGEisnzSNQ5fPa3gx0I2crWsGx8VQbO10prdNlyx+XgGCsx'
    b'G/U/FSrGCraHQlKAG1eU1ZAGUBGHHL/OJVk8Lu2B6ZemnC7gWVZgPh5iYjwnLXUoUTYDAMbcoUqYqtEB0lZtXqToGXINITf3'
    b'opfj96UzMijGvZOyPmAidVbQV9SbDqd48EzrlJa7+KcYjTze+eR3H7zQ47sNBepg3VIgAoTMgWGH22AQ+vWbEX96Elss8k8L'
    b'0HTyrr+l92UcbFIlXVvCcgSs9566PhqEcgGk5BvwekgpubkPuHRv1cP0bbZ4yldbPhXb10EAp0mTZPaSQ1DeRNBpPWwFX56y'
    b'gqK4yl1FJ1cOpgmrQ/eyBuESi5FuOc7+jTQ2/M7Cl3MEPSkOuPNGosXkQmebwQmDyQGKRySmiFty2TKubZjRhUxSGdIX2gj7'
    b'IygIE2iNVPuoatJdD7CaocJ1+ZLyq7BGhaWRQmgysLaAJw9hcntBqmU8Y33873Il6AM9CmWEGjL84vSsvPTzYVpPsnLWL5FA'
    b'axwv5Te8rGrB6rPskhr7l7mpqYeN2a9i4JAijXJZkitH+J2b48yeTYK3KXiiUGJvumoGnwXRpvuVDmA6R4P/HauM5q+AxdLq'
    b'IHIs2ELArwENmAqH2kH+JERwQFTDxYe5BTpt0iohnO0m+fWXdyneX0LeSfj9aLEDLbW6Q9nVSIotEMOGqnxxfhyc7QDsdIqj'
    b'2Ez+RrYnn3zo+J8gpaUrtDMOLoTQWLWgqyuUqaOgWgmy8GgWZlPVn1gwQyraYuwlzgvS8NTf4sVveA14QzDWPxZ3PU1v2Zyq'
    b'giITqWnPdDdBe5cWSnuQUONZuOGbDb61Jk90fzKy0om4GoJussGOs/gUeSyNDq8N6QepfEN+8W1lW9pNaP9qRpRUi9vAFYJW'
    b'eew8A/QnjellzrXF9XdwicJYva7d8cgQcE+luUa4k0Q2M4AZBFrJTW70WMTEe35mCTuYM4ygYW4lhymDvs9WATxnfA0EwJou'
    b'JwS2llNkaDnx8otrv7V1hX5MbkoVvss4bPyiPTyTXJI7u6b8iF3iJh7hhdBa/tYtQt53Z5UqddLJobaqwdsF3teJwn0fdiPP'
    b'pnyQAdZ8oOHpTUZGYcIXo+Y5vjteq/t/NBZ/WHcXTURpMbFx8x8KZqjwTi/wbSDALhXTNTm/wfXbwwgAQHNiNnaG4tn1GUto'
    b'+7K9+do2vF/vkfZDM0A/BYcf4XdObD+ZL+Jqiy9KxZNt0a2E8zQujChu7FLrIkf+Tf7TGl+FYNO6zhFCFViDmrpkELwNNVe8'
    b'ZkFYa/jrUJl8hENE4iQ36jRYkhN2RpWDQsJnkqeZXum5WHtoTHHty7DDW2y8uAVAkKlyu+ELdRGAUx/gAx1AxZyAxmZBuTwq'
    b'761bWfMqY5wX9jUuUMETpfUXCvU1BlnbRf4pZQgw/GcoatWFCCthtgZFKQD5U3CRS6C5OCjb88Wsy0zT3EJ6VuIUC6k0W5+7'
    b'xf8HQIwUMBY0PAAEjeQfdA0c7mGz1pMZaLovRZkPA1ZmCzRLuGfA2fV41xywywPzMWP0aehznQiZ8sc/iHJUCfLVfRXLoGW0'
    b'GIciSBllBQoBXRcO2XX59KiPwNuC291WsEBxa5rPkkVvLvXtIFFiYqcoUIQT17pbJRRFsKLgGSxZu/PhHQN1Dvz5b9yixlc2'
    b'xE9oUsxnKF+H34awp6GlktdstDyNLaDSAxWiWlAZVYTotrCN/5xYUfvrrVH0PrT1k/874QPwq2H1wIoochE6OeyyRuzX/kEa'
    b'fj6U07HUkTzwq4ke5PwGRilkxZ7TfGhD0J2/AqXj5JAlEe1fQxvAAD+eQYdRkDFx8xWsg75jm7g1JVvWhIzEzj8H16PCGvOp'
    b'yBReRUQnX6PDOIRgdzW5ZxVRZ2huV4AgBeyq1D6fdqNDpSm1gMzih9Hk2CL5DYG7ruCqdlNhfUAwkECt3vo8/uhmbeurdScm'
    b'MhWx1AQblaKk/4vzzw05NvomUTTkzfWAEHYGRP9Sz4IqF/90FQK1462ojQpp6wf5ezHG7yU7NrZl8fGIuraT6JL0LURjSnXw'
    b'7jIZk8+BF6EI3csYOtSbxwmERDlLbZI6NA7blLMxS7agLef0mn7OIZJF5gwO2J6tRQmRYuaExyCVr5nPMknuz+jT/UlBdCGs'
    b'5NPY14E0bFgnaG7snq6bjXzXa8IAKTlFrRuF1OFPKvUmp/UjU2l9unxyGxZwyCwt2QfbvAFTGadhg+DCVWqXb7Qo7lKPeR9y'
    b'CFcRhvYsHKHgTzBLhwcC2dRgUfEy61XtZPOuQnN5qOTpjFVuhe5t3EbYISNtl7NZnQnjR6nJ29lmiRl6c+bqBe8dQiFDQqzY'
    b'jETv/OC8pKcNE8ele8TgwYUbC7pwe6bc8UcU+8sHxomXWd6KYLmMzlCHyJYxzKLbYD1ldKB6U3BgNG5TFjU1gOMHppNRp5Je'
    b'+RAh8TU9Tu4mtvin8D49Bv9zauB6li8DkiJ0uWG5vSiF624xGorR7TZ5pMMuqxs8Rum5QEpFhGYi0pgJz+xwyl6VkLa2I23A'
    b'C2/CyOtv9di898YiFcNq9HT8c7bXlMEFcLuPLf9/P4Ln/ojze9qeF5KpvSFYdmzt+1Jho+JXIMvxNK3FgYvV/Cj4tvF1UBsT'
    b'z5MULKT0quOgNWXjL919A6IPBxqo0LXFcSDQUkiK1dBoHL8zjl5nxIC+SKbMAUHTpTJLT/AkqzYbU/kf4sMK4n+Phba7Ikbp'
    b'e62NEq01G3Gf0iyqEaraWtbQGTn+d0fP25ruOjEeL2fRvEedKTTVCUs+gdAboERCIEkmQ/i+joXdq2DsT5wOu12+QtFr+dU5'
    b'MGa5y2ZdY4dxlYyHbGh3bR3x183c3jXbXzoy+CdOhSP8dMNpM4yyyZ3fgYj/uxrP9vsXKDBruZQvpjn1AEufzIAth2nmXVZh'
    b'/Hu2elFmOlnGhVjzd16tFAT+eh+q+OKuLX/Acin9/LNq1uBRGZZDA4yyTdCcyZTjq80ddIrZfQ/CO/cvOIp3c8LDx8sD55hl'
    b'cqFIf/y19m9v22M9c9GRciH7Whx3//gQX6odz0b+lRmHj768KkWhtjZ+Ly6CQcmYovBJI9w3EI8/rkxpGSuKkYKdNiiigS5p'
    b'7HzkKoiCPRBNPpsu3+NMTajHUp3igQBX1V+eTiYIQ8m1yuCspLShnjOPitwyU0dAn00NbtfNjLuWX0jQx1Ira+hHreoLXyQj'
    b'V/1hr1I/P2Fp8zjfVMPPgd6kJzo7pDHHH6wuIMxDKZTdOs/WuXexg29KQoyqCkANZemhEKMMPXSsyMwtnch+h2+WeT2Y5MWX'
    b'dTHM6MkGmrQgHFJjKJyhy5pEuZ0HmNzAd0rKRhKPvZh33Mhyekntdocs7ee4oWB7XXBQSFXVPvGF1nMBS+FpMgulkaXtbxjQ'
    b'jt8tKLbjP5DsYZ+uqhlLbF16qiA+vcEODN6/4j7sli4LgJMGyclkvO+eeDFxc2VZM2avI5K8lpehN/e8ijHFaUnnSxZO4kGZ'
    b'1+JUT1YkBmqL6id9jG2Q2qGkHZB/mgsCzWzjAArIE//01seBDeMdWceQVGKzG/ttGNYuGjDxT8dLLEeyOS7gzXrMOtCql5zi'
    b'Hxt6U1W39WjHlnKkyYu/mb977qtMSGABJgj4iWWdJPiBWdPox7rfxKbtPDaIRad9u6FPftkGW9KXvAwhOXIckknQbNLzQM47'
    b'cqCjZ6U4lcGYDRRRlZzWWwTQVu0qULJPr6ca5xG4/3vruYQ+m5jQER4n94hDVOe+2IhkyQ+oUIpU08CXQftb6NA4bbanQDFr'
    b'3sI3xCkFw37U+SJfetG0i3l1VKHd0Ecv8+PoO7GSpZDd3wAf2+iZflyA/SxcFVz+aDEgak67Ne54nxeKbVvzVKfh4n9l50AD'
    b'ZHXXbpi5G0yFNFelwm8IAztb+1e7jIJ1V0npsCP6RErH4vm3ijX1VTSes9d8Tjw3aXId873uNrjjmKOhTN33iEcqZzTHoTPj'
    b'tdY56CXkR2YJrjMcR6aL0IpLGldi7jcocivrZaPOrI8GhSfkfuSG4NDdtozzsLWfUJCbP4vgjKRnmFsL8sUZP1jKyvBIEuoe'
    b'14B+E/z8b42xz7yiQnWTjcaazCf2LEB61a4wqtBJkjIin8hhzcJGb/f02WN8wL6GXEjGPSv8Z0+B0K1aCzejMB0QOr7/JPbv'
    b'sbrRLcJ8yifYbG+gzUeVLl/cJHXBlcjn5v4lhM69VnVmtTGeHh64Ort+v7+jE5w7bOz+TosBkw0TVPNdm6PQBJ/V6YybNJ8P'
    b'35nV4XYdgydK8pKlAKp2rMaqGO+BJa182mooeFwleFrxdHqlR6Sxnt4/ggtSPY2jY0Yu+n1bs3qd2Gm3M6K/M+DhOWVurGI9'
    b'oHmaGQvAWGNwGE4euJcrmWMPj4GbDyzMX2YQhiask+CHc0+SR8OcLlD7f8ua1nwcPazk3zeVgJw/1aJwaxlSsuEFt8WbN22Z'
    b'Zy91062P+v7/G5hrVW9QaAUYD1MVELiP7FkturldCYEOPrk7XbBpg8f7ntRLHtg4n4ln3ypbMuxLGgL1+6pfVFueFWLKj8eA'
    b'r0x5dqqKcqtdGv9t/s/Q8W9KKL0TRlHmwruiDKJKJcMGywf/tR0qw41f0P/Oi5blyh3h9UzO+BeRN0t0rtJDaz5ioLL+Qc90'
    b'hUBlIdpa0yPW92iB8+KS4E/G0sGhCSU9JUIMONhymF1spr3NoRSWGo8G4lqh+B3CKuxkipEc1xel5tr1JLm8zM2sPClpKQ7e'
    b'rW3GQAW1ohALDvq+DeiqwALZsTlIUK5pJnkaQJbBd/Dmw+w6jYdW76UMbsjNWIFMjjnJHA38uXUD+uN+3cWPIUpGzPd4ctlw'
    b'fttRcvDxqoCz97XUAblUrWfBd8V2D5rjOwej4+rAFXIyXz1d/aVw/VRdqBb8Q7sdJ79PEctbxwIhY+btNzEFvzYygKEnFV3X'
    b'f7FyHlIvujzZtlA2fn+SWQQIHgm13oIuxFXPE485S8014sGM6yOCvHHSVIciVJnoHMZOtvE0iiRBmI4LBiGgNRWmKrf3/cN4'
    b'h2POhP8aLE8hbyI+DQ4ZsmRZgo9ZiCNbc5nTEZ1FknNbv2nR0zmRlYhYGK+ACT0ysZppmDovuYvhfa2Ynd9LctnsOWNTq1Bu'
    b'M9Oh2FSSFhkGFWM+PX3H1ODNywuT+iF78BpCqlKDEm6okOfeMnuH936AawOm2x3U3EjzotY6z1fDdhKJi9t3Kv4zSuZBbj5a'
    b'9JQIdHHB0Lyf3J3gQWdJ995zl5RxkpaqdZ4/gLBOx4PvzMTP+lU/dQ32IqEHm9YSqAl8LKaPqtzJTHnlYbdOfiRXdml/mvP0'
    b'LA9BTYJnlT4vhoaXGjrtIEpkLTHQA+0cEc4aRBTeMl0MMO/zSouYJWAPH3Qz2bm+WBF/OgJkfqyiyGcH03s9kiOAEftp50Sb'
    b'lcL/I9gtPjUFR+AAuhlt/CFfymbW4d+XvV8BCyqU6GzBRXX8+fGpIphfa8SJCDZ0O8aBIbWsJwAQrdePQolEwJ1N+MBQz5wF'
    b'yFxv/RijGB0KtQz5atDBE8juakFJPqN1DMmfNudyuCbFE3egUYhzq1oRv7mNlHMo4dwBvEJRD6TDA4R7+/PqWpUMHWyTK7hC'
    b'J68RcFjLCyTcDpiRodCsougWr29zSPb79I4BMBmqipXN2v23rKi4RIsOPV4OMdtmBII3uQSXN8yX8s+1KM4fZRNFD6Nan4FF'
    b'/59zOyUNqMPxIi18YT3FjPRha2kvMQ+cbwU/rp1kx2tQ+6XPDKfaHKyYV6JLy21uIcupvNQdFFTLb/pE7jmatFBnHuYdlrMF'
    b'RTWV6h1S5JI1sfLzTH5sucVfwyXgN0FhpHw8HL0iggzAnlUC1jOW9U56ZfhbaRzFBtVlF8fpaoO/WAz3fG8TsW+4Ye0f86Ju'
    b'Ko9DHnFlG1SXBm7Ouhwtsj8nBWuml6/HkgLb0J7OVbPPhIX/98aST3Cx59np4W9Galmg44i25CUwvG8Dm1QVWVdBTWgT2k/F'
    b'qpP60vdYzHhnoRyd2NZarAlkT2NlE8neKN7tBqc76fBaOAAVe2Yetuwvn1b8NONkoXv4It14VfFJHVBmryrI1PbfzdD6kvGm'
    b'I1NPCP2sPQPO1Av0awPPmuSUpoAIH1oLDg+TYm0fl9SjgODfKNsWp0/HFXZ2+Ij3+9bAPW9VW++k+X+VUKhQO58B+tBTc2VS'
    b'PTO0lk/yx0aeuP2us3sd5g0UjOpGgaIpylsWe/xlKgl0nMN1Oc8vS6kiksiBzNP0NPbLtqAclBD77qkXXf+DaCjLwnqIO+WI'
    b'KFV21wtBYUmgqRuxpYRVvHrFyNTB6PjhX2jRChLTqpCjEorMgPMAbhbj/LNvWd0Xhgr83HEFrqS4EeMhUyfxzV39FjLkBgQx'
    b'kZYMpT9oyJB9OFYeFv++0O/Dx6lEuE7iJM3uymg9uAEOsNgLuAjFcEjgNVcnrGIYF4U+yDLHr43zIeyDkpw40qiMq3tKSsyp'
    b'qEfMeBxiLXp4xl5mYszwayk/A9pCqeWHGjgV85eZ3ZFCsscJ83G59WZh0yVOW4jcbY0WgDFL4kRbk3kNrWwKjSxdUhPa5lcv'
    b'SHuEiXc7fLoLMm7TzSoygnbXJ8EGenyCRyodKMA8JYy7H/EfzcBUPsPaStp3mslnKdR7zzhfFAVWVIlJNNZFictRrPii8cQx'
    b'aMJ8OzW6ZA1MMHEmSlfihp66i2P2sRqcNhKWN3+ahN6yWQvGQoYAf9Sfjs+emkok2rbkpfaBXvZYnxy+3jcR8jx27sZlClgF'
    b'v1RbAzwR5x6UpEYy4RblwoKCvgoiSEuqvYKmLvxhBPvrRpvLIwSKDDXITcIAET7kAUnPiwVSn8YikmyrjGwiEtYBQfZnX5OJ'
    b'8aBcqULizRuToBDLst8MClkA9EUPRUdboVAOoNLMVapuudOR//bB4IcrKodhWWQ36ASJ44mth/DU1GsMDoG6USclCWVNxsEA'
    b'KlDxI8qL/gJgQRfV3yYObo21FYuPmB9QisoO0GtABKpalR+JZUgOA99ES3fkn67ha5I/OtOpOj5593X0xXg/qR2wo881WXbM'
    b'2tjnDjYQoeCKSkvc3lHmihqcznRFkXTB5RUh7F8G/lMQzy+1OHbLjb9K7xj4dEQAdAcw43waD927mQElP6b3TZfcnCpD55Rl'
    b'kE4JAXGlapg/z5uucOstg37Cg/uMvGeht+FZBohbye0HyV1ppDxrFwEsCdQqLkVSCNDipzm5u+Mkogj2yIlbjFldcX2Fkf7M'
    b'+NChIP49XwxQEqRnLJseEVLklTPsYEglkkxFFK2J3YinczWgdEQdc2aoTWLxDr4Xw1Hwlspkxgyq/bghN9wEsQBOFYqtCl5A'
    b'7DSKllt+71LLx1EOhWBsthJJrdhOcZ+VyU2gXa8byVSYzjIOzI2CBQyLlazoHmAB7jnD8Oech5RAxVlJj5cV6wQ7tHUkMgVR'
    b'EHTPjqgZ92SwhxkebxHqF1cazC6up1SBsj+3DBfQ+oDGYusFcYIggHRBHqKW54f3rSOGSQqymeWj1jw9hHb/clV+S9OrtbEf'
    b'e1lNsG6fBJL2Q4NjhXRlR61ptArR/KkJsbAfTtIFGrBxTNPK6FM4ywDMIGyNcgNi8Yl1Iu6+SaD8yUFqq11QsRNIqhnA6ALH'
    b'pH6bLvqoJcf039Ns0dYA3M22hcG+oW1TKs6Tmgc8i7+KQdH4X9XYW7tmXA0S5jbqzDpo3OWWxSmKD3UfvzWZWo4tibKBdG8O'
    b'DYj+Z+b5+k3IzjGfmihCr5ympTztt9ZMejzyuf7a3Q0rTdq+pUuzbyNeFulF+b/lkVHuWbdvkriY+j16BYkWnOeoEYfVCaRN'
    b'PvbZEhdsKUIwAiWQWq5rXOdJsGlShqL3ujrjaFYxwa+2A2Jl9fsOwqMi+vNJvuQbWDKMRTn3Ind3h0tgsAi8hSumYhc3Oh9B'
    b'IqyA6pTCy4qW2l5+dv4tZsnQ31YpioMPhQh1OubxuHDKttOYUdV7HKzwhbR+XYkG6tzDWAmE+IAYlwIdU/8mQjZh3YegXgHe'
    b'P07VHYvV+Ho2dhEhesRwRhF8oRcEMyrqHWT8fhb9PiIzJMGzwl3r2abM5TnxbBPiOMgSGecmE0d74fuQX77qBcM+u8aT49jm'
    b'J53jY8o+ZA68qrDhLDPuB4asUvU/ZAAv+MrcxmGvTGKW5mJh1hislMoctxz+VggceDet7EVqa0I+iIu2jhMZ6I/0t8mOBQGJ'
    b'eaIOnrZFnfmLpkIziu3CbOZ871enj6S2D+2FhBwNulvbWbniAIflNmItg781k6NtviTvq1o+3o3xeeX/lEzOZinfLL4pacv9'
    b'ZThEgxe1vHLOgHgc9a40CV73Faj2GvRbbGE3ATZW4SHu2jhJ0U9gJpHREf7KAEppKP2WzxSqgjuD+4Do37A3oF8ppX0jinwf'
    b'dzGuEc+9Xs7U9yD8U1qKIkPYacKzeWoIpIetZfr+V3XuJpgx9gM5AVe/zTUu8WhRSsqqFIBvXWrwqQF/gpz1blvCc08K1ful'
    b'4AKLNLmxLNxPsIP6fcNuw1ysK5lT1qDhYlBX5UX+/hoKRMlaXuLd5EKPebqoExCssILxVigGnkvSwAbdqoZAkO1OYy9sATJK'
    b'PxwgPE19G7sYEgz22yDZo6afiu5vXJiMPU0Lgy+pOJa3Rc01JG+57RteogUM8onVWA0S5kroJmtCUzBlUELkIbOBU6wmJ0vo'
    b'Xs9mRujOxcFGOpC6MeyxDsjXbNIItoHOpvD6T4Uipa1cT1iHMzeM6EbedwMlegjG72+bY5nlSTeYzZZ7tYgaP6whvyZD76p4'
    b'ublDXsBwEb2KN+bd5gRc1MVy1eebTbiCuerDSvNgOaYv0UTYnYlP23dVxp85C+7W0vUMzwfra6SRZTN6DbO8aPWvpVbxIDPO'
    b'NvYEhbskge6KdHg7APo2beAntOYCULb8NqqNiRbvtLV23+9ly4KSE49Ozhd2r4pivQx2qhYFtTLq49YhM3oLWTd6zfV6lxQF'
    b'wGo73fP781wk6cmq6DLZ3TqSbiiRzZwJXY18rK1bHlcbsSz8nmg03XFryGn+0omwXyD1ITr1rglGiUk4FVJ4IenT79bsO7pz'
    b'bVsf1AmsCRxP6mqU4Appin69LSnmBgTEEOCz+zs77QTA4YDYScscVcPXph6P6gvaprUfGDTgXZoPa4nxATbZHgUi6iHu/52l'
    b'fcwD/0BIdwEWf3PBBuSbfIZK8xcibl/litMrn8Yhw+N4oLWkF72gASwX9F7L0ZZPAfilH60KoPlcOPNbm7CFF842oUegdFds'
    b'gzndigIgL9BRT+e7qWgBDw0mkxPQdzfgAGl9G5Q9etNh1ntnfBAaEDE8C/koHC/swKhzjxx/yxkDQxNYMPmzDTUyTM8y0Y40'
    b'/0uEtkgc/HRpSk9ef2we8MOcJpz9NzKAH29E0SdFzB9tI+xwGn5vVuEGdY02ZMxy2a6+zDPkIj8XGz5DUOSHwILDCL3xZUU5'
    b'cStPEgOYdFNmRyRgyMklpYCrQDPYOoDzeyZ/XumzDHoiael9LSxBkppbOKYB4H4/wTcBRd2k0NFTWye1W4KC0QGnIhYvNciP'
    b'RjEjdESscDHCmPZ24oRQczJQOYkTXIds7CKxtZE2VjnZArkwJRXmCJpecbSxQU2gx/RLY8IkCe2rg+ccmR2DEcV/rPfW4nz7'
    b'RC0BlbwWW7V+5gM74bSCrcEEkBbVevM+FBULhZwSD2Rhxyb9ChAVWYhHYQieev1BmwEhlpcw0SasYMnkBUhXcBjEwiPAnBA4'
    b'ktb5E9J6VFVLhlk83qG7WY4FeziT+Zw5pBHVzoVaZFwl4zqKj/DYK2xJqwZ8aKQZVIypIwS4rTiimHPXCx5GQtNGHZVjtyvT'
    b'KVCi585ckdiT51G7FQBPhQldBLP3Aqb+Piz/TRYckBgui3Y4RvgYTWIhtGp++x8+kvYAh0oyaWuQNBCrGjAaYhLzvdjFi5uq'
    b'Rztc4rJiaP5JsHcjNCgVGGQgLORFPT4FvGK601zgSrqDwQd/ACzvkRIs1jM3aTN1Z8gki9sMKrUQj4sSOCi/pm38KJ6f7nrf'
    b'm48Zq7vmfBVIf7pzFFjA+Yt97+P/0/PGrXX63U9IZpjVETV6OWm+rTnh4DD/QOYfM17cbwftUyy/ZHo91RZrTNTVp8wFtocF'
    b'ogQHsSRIk6E09MMFDnf7bMpQwfQzEepFbiFlruY9ijHL+vDc3w5gru2pCP3CDweaAHK+l4bO+9lmdCJcdzCZ/A5t9ZqT64Fa'
    b'd0btQoGbyZ+bfCOFl6taH2tHuyP2wOCzNWPTv1dw3y+Mz39ulshKXAoEK4iUHTbg8b925FZQ0LfRDiY2shlPfrpq1gUFR09J'
    b'lbva+DpCC/cuuVhKiEy858R7YIZYe/e4/U3wIaf57+WW27GZVOICQGZdBXsF4xPvjL9LWzEIIPlO2TbwBVmNGO4buHVX4YND'
    b'vbSzkGeUziqVgc5kjDGSP8GVQYu6znRC8JysVZmlROQ8OrelsbNG4LHEPhDVwgqrGdUo5OrkWcYtazQxghqPLnuju4PJcHO3'
    b'wl8ExF3uFfLzerrAU+A677tYL91Azf5Em+yf0z2fEnwk2SJugz1tWPqXJFlTV/ASSyKx8lrjzEbh0cX1rjHGNndSAd0y1VcT'
    b'5c/oskFmJT/esRPXPVCHKp6q0eL43378ahEoGaFCNPvX8iiY0gqQ+y456TRPTrm1r7fnvJR/eBekXAgH6V77Yzn6EPbdXSBY'
    b'5ZwSYaRIXyrzP31bvWwuBp/FmiM0qPIjel6F6W519FaM/z3sLfU3f3QVnD1v3vy1nzQvlj7DwzCEMR1Hk8n/sgsvkcz/MAqT'
    b'yWyOvSsexPjKkxaqF8aPFWnssQPcOU6nwNGG2d462ggOsY0nMSumIo1oGTimhOCTWZkHV6oSErUWC3nkiVq1RdLcbEj/2yRv'
    b'E5ZX8b4ntvIze4Nf+M9GnPGVcR5hjUU82c+0KzdBb7EMyTwsqvw4zVVB0O6q3S4ZQUsDzDun5w5mJM2Gq+Cz/ht2nHnv2FXg'
    b'0b1jGtMRK+uEAK3gf1kPofViJe6Spo7iDTZ5mKRBHHz4zYC7Sx4c+fpWRsIhBDYA4ZPvcov5XohV/FoNRu08qqgwKarZArTX'
    b'XO97Wzr6OHMajQlHGj0feqeYEZm8/ZlDVlJgnmF9VN9R4rPpDgGZgvDbouTbiXXCJXuid+TKIO29cy+RCIuJS2YEj+GHmp6D'
    b'TsKVpeirkioExo9QI1J+kUNPDZV8PxCB1S/9RGuxaxtKO4/e1CumOLMDskyZBKrLjXRVmlJtLqOf9aSjg2PSBym4bPkYj/hu'
    b'y7qupY0n3C1Jf+VNfPpEhhKoRuz6i2Sj7bZB5a10/KYlLEXGF1U21UJ1PcS1jrHLaYEaN+0zgJdj4sDIjr2hXLDmIG64lr/s'
    b'htiwxore1OAKVRy05F27qRc067EdavpUeNOP64uiuC3QSSGtVFp22YVZsQJn7/FDQ2jvBZEBLMQlbxz8W1DQ0kHxwkZqG4I8'
    b'ChxPg141fgE16dCMr+zDBrs0O78Ey10nngwUsF+JRMVDhX2TjqRJ7bL+j5KyRnbsNqCXwT3UhhpUnqcA8P7I3u5C/WZxTUkT'
    b'vShfs8q9zNwG9NPKDxZW25icA3IK9fGwwndikGGSNf7PsuKOvbsy4PHhX8yBE98KmIYtj814jJcA6ECzzOgTWJZJB8Y53UJt'
    b'06FBp2KAMQQxVJi60rh/ioJcR/y7OHVwRGkrjL9m3QqStkrfkTs7vTokzbvZaNDFXo0hOv6QSn+0a6G21hrrqA8VKhShTCzA'
    b'mC447mptQ2gNzQVCdvvVCty8EyarBPDu56Mn+9AU4fZfUHXdUKzYnyFGHCfG/x/NHS5eoR75a3DQN/KwUlXZ626rY8znqHCJ'
    b'W7IExZ4GKFSOTw5Wq6JlPKcHE/2MzUbIjkCn7+b/WYdqVCHJZoyldFIsJY0VhXxk3jLlPcLOZze/D1U5ZFDLJ8J0dZ/ZTdxL'
    b'Hfj/bqYAtWBIbIgMtZWbTM9/ue54/IK5Dbe5sHUDAjGa1UZZmvdLpdH6a8RrfzrBHYvN+CXrwJIErAADzZLpqjKA0L7/oXkG'
    b'SABRu9+56Pa7qkC2EpnkceZB/fx4A+G1gknxi8++brdx3JROGu32+1D9z9yYhYLK8lPjzSW0N/koafDnIyTYzNHgYUZh3MTP'
    b'aONb/7qbVqIz7b5i9b+2IZy6azNV7PpJsV0j30xhSVVp2zJGYmitFlPbY61Rp0WnOpM9SCOZjq6cKq6tkc7xSUlSV7waoGxE'
    b'uTLQhd0wC9DEImCOODCoCGiDDLYkSgxwJB8H+MdAM+mZ9geXEKtJmUj3xjCHQeK8uNku1LEikvvXIZPjZv5DvLgSyhFtrOQP'
    b'GKTVsbhWMmeQcxIfbrMq1+bW131BaMalKE0Xx4EmInU+IfUVBogOQC5g54DTHCwdyFiTcjAx0plINCfMwAtct1SCGy7U0u64'
    b'hCJtv5S/6CMiZtytiBrTL02SrRZ13MIsPQLxp6WNnfozGB+p6Jpl2EhGCBmL4Khex+VJDi8UqTgCDZ5fAJHHVPjZK6eHi23Z'
    b'SVw2l4U/fW/j+bGEDnJmfwON+mkrZk1+NU3mwCl103AYKw303O0o2zghR4olB3KMVyfnwYqADtR/LMn+76rg4dI1AFFvn4Nm'
    b'qAJ+L6Wn5mBRFEDAYw4debG3VDBIi08i8D35FLRa6o5757KSE1JscsC3cRRmKf70JLkzUGn836FMYhyQs6ZEofdUogFxjUTz'
    b'o/cokwO8qqlEDqUWRha5Xpbhka2OljDLt0Q5uQCrZIXOGs3KGtslQ6qjdgGllXjHa7G2SUC6IytqMc7Ta9CNQbkWneH/Btjm'
    b'MEIecIohXtt4m4OH+dRSxLpOMwoWFT+rXyMT1bRn3yBqXPliEqAjaNr8iNZOoCxx4MBOjgbLSA6CNkIMAMOgj8SEZlLztha8'
    b'c109xvJMFfhVoh3iceQFOqBMzOKN4oTHqFmte6490Wuz0Oji1nmedipSjM6G3Mn7kVeKQsLXHCWy6oym22qXdlT9wo23evE7'
    b'JqAcrJ0Y2g0BYfR2K2VdeeZzPm6zB1dsWey7e83/Il1ni8r9njJwffYrDOq6ISXawZ7LKITzwlgtAl1vg8nLEMnNarievpH6'
    b's0d4nRap0MoGnUkRpL4AE8UihLvDpE/mI6o4LElmqW87eb8T5ne/QW2e21YtGEuh4CP4/UW+z2Wudgrcxk1lRWcZjd6NjaZq'
    b'k20a9iMct11Lk/jQaPrvsfPTI6kQwS60KBmAVewcWxbrJ1gvCNrBw1BjhOaADbY9i/q0hGlviBtPKZVEn5bw9bVdVFFOkk6e'
    b'Fnqt9DlGF8KWito1SFSBvRFwUvfn52C2BKzfD3S/57g2fM9fh7OEGHBGgbb+sa7jm7GiF5wny25MTBr79KgX1AERM+JbqTi4'
    b'LFCtrYYfK3SHdAP/QBVG0BsqkUT/PZVlw/kirnpDwh7AMAe7c4S9mulzDQAQ3+FhIjVT8z7SujoCKxhlR32YYuZI2720PYfT'
    b'vlUUGuLW462d4ucVvGDIMuR8haqMvbE6gnDdQm0j2Nu8GW/GkcNKLf/lA/Mw/nJolL0YUq86NvKaMjdUvH/4j94FGzr/5iB2'
    b'CRKCBDOoihZPtqbYFXFYzyvwyoQjR0bCxCvRceKhpmJy9MkiR+2NaTp0MP5vk/5wmU1eaF3VI4/jV/VuZ14ngvJDt/bfKsDT'
    b'vydLR1uL1tY5I0oD7TvgGZKYJr3nnk6EQaqWFkdqCgBl58/LhomAOKZrJTzvdy1BhqEG8b8VPMN5hN9TPhMXU9d9tpNQhDU+'
    b'O6n8rS4jSbo4+CfAj+7f5W0iDkU5hIzPghUzi02AK1RDJHgsr5pAe7t78WWAaabwglmypBPZpq34XbRMQQJJwCd6EcmSl8Q2'
    b'ixp/9As8ewHduEsZJZ+UHYSJyYsxi7zaqdaTyM3rWeJnQr2Re+DDFoRvGGXyG9LuQ9s2wL24ZyOaRFLdKbZ/o+sUwLp09OAa'
    b'oViV5Qui2sjEc7hMIMX3+JpUVDI/rUB5sYa+vK1UWAp/FJ4y9CLb90bSAMmOqR0mdOfoz+PE84w822+wTUwOvwPg5VGqyVgU'
    b'LOOQZmRMo54HKD18zk41jifI0hjJ/frnZaUx4pNOmKJQdlSuGp8BbEF2B6MxyoGu756ZRJ4j8B3DUJhuWL7hj+bhfjId6CV+'
    b'IKScY/Sgba+0HqXWDx47zHcHA3H8ZP6geoJv86gbmq1lQKMBtovGYUekO+PGZNc1WQT9sIXiQ1Fcz/A1wqAv4zGxnwkA+duU'
    b'CpD4BEcAf5O+9LzgEO3S/l4xSqnq3kkbsAobtrLYrKU4SdLPEmX2oPk/bXJAlz3T2duAjEWau8MMimUoLRMnNf+dMqpWraFe'
    b'YNw6D/dcv5g+X9XrDuUcUluQpO0ZbxlNxBh1rz3xPYU/5NZ2kFiqxLWM+smMfSBAMLAuq8KT/rEJHkz8fMgeWNkXvOkhTmpL'
    b'3dnOMJhXUEw11Jqp6qSvTAx+funeMZJM7aN6+pRcISUZIGAs/Qu44aiUftU9ErCf7evPdgC5N4cJeGJROUWWOgEBsaCg5HJa'
    b'K0Vp/3GuLjVImeMUA23nWwI/gH9Gl1SVUF4hxDS7sv61zfFzSRoc8ozLmoMXpZh5e/HyPT1yTj0U7XREmbi2F+EylFz1WbRg'
    b'UCep/7Ue32YmoWM2rm2Zxb6krAhXHUGYaLnbay5MXU81KubDMe2xbZfYh94V99dFZPHz+gOx8CFXPK5e8EeGjVj3GYubSyI8'
    b'wTWxsa/9V5pnu7+0FpOIdfSRTXtZEjQyue8tPTJdPwmumtwPCVVUvGGRU7nJWxFxJOFB/X8Cy1IPM+8T+Ud4kl8CTpnGZZ8Q'
    b'Br6AItA/33qG/Ofih3BtsZuUith5trhvznkpEy86Xnuw+4Le3wLpZAvl8gguqrIj/Lx9K92JfaAXxancgjo6kp7mmQQLvEiR'
    b'kUa4KDxwRpjnBCsqLBZlPUKn6jyN2hsd3diBMlCoeMY26laVeLoc2o1kwrnkfgCyWmKaIEBfdFpo9M2112idJAYCFmarXuGd'
    b'5aYx9bbz/cikq5Ct/tatecHXRaOhfALnzw0eFoaGRIFO8a2uldbiqLKWpLP5OsgfwSFzj3zrf3rhtj+FFUibg1JwoWyOotih'
    b'zTRGE5sYEvpxOHnjURsYPqUYZlBhcmIeJID7sxL4iuQ5Vdbuxz2BiL1bvqjq4vSwwwf959geWsFIUiJal0Lg9JlxDMb8uf5D'
    b'uLDPBe9+lkqwnOwAAvy+458UGdogNeWLJEaukaFMdWpxDDshUR5h+6Z1d4Tyb7LONmpnzEHSF/ut8qNZ0n+vmjF0UnTJvI/6'
    b'3soUmHtkUkb4yXrdaFZQ/okPUd6W9j5VgEeKjMhz+VT36nhz7KV/82zKBeRoP7yoDLN7IsS8MH3z0X3BTEihIYWuyHn0vbVe'
    b'sg3zYU5OXalk43N8wubmI1dg0N+cE+Wu31RZq5gRPb/FMv09tsYcddJ2U6C63PYFuYQUd+WgxkZFCz9FfU3PuGKf60hOHPMU'
    b'bCQXERC3i15ES6uCr+sO4vyRJvFlBOYgJX219Cc23KP70c8LBjfk95NcQs/r3q0EhNL75PpKbunKqHxbE/82tIKlvPjoQAca'
    b'4M3ztGWDgMFUIQnUxp3Gu/H77KMTNHfF4CiOl9qBzwl2oyG4OzGiYNxf70BtbgdISoC7iQhg9Dn1Tt2gH9m1VzACsqEeJM3y'
    b'lH7+t1oi5l+lMl4xhjXNJwRovB8X42/ACrrZGYDpTqznG6rvrQ/MOn8Lme6GMHyOj2K0DbDr1fRirWCsTYpwyD1hcmvFADAq'
    b'fdc4dz7pxdPxlNkgJnGsgVCn/3JCgGM4HPcQuvQ3fh47+59Ndv0pLkICaUvXC32lLIwLCATtBRvn5pPDJ0wTJMgP9qodR+85'
    b'dNmh3/nmFhOhgn/a2gl3q3dKJxUsrtrfByMWLyo5Hj2ec5L7WhTx6Y1W2HGl3LwajjUCjv3hKD34USCrHbKADazAO1M2Ivsc'
    b'lQoKhhTrlAall1t5FWLFHa96pnecZGJ9QPHjF/4QHbzEwT9gara62n1vcLUb6IACsGOujACIogRGm9aqgWJ5kS9CA5J/TeQL'
    b'sr9nJb6xQ9kaIsxB/FoWFTOpK2W5ItsKm3hgP19wJaEOvxou0SXIkQV6WSSYnyV9W39Y37LwgYXZaQTkOk/xiWFfyoXyK6N5'
    b'nfayCD4so321TBb6s4h5nVlG5oqSs8vP0b0p3mCtjSIJdVkA6ateM4WNbe4MI+X4RXlFiYPc/WUupRXxGX0QpC7LGzIN+oPv'
    b'WWvwfstI6S99QndWJaKwBpJ3v1mhpc/Bltmtc3jnwN8nqWWzKO4wtup+cbJj4qJkLu74txVGw7oJamF6J1CWkgX1J2eVVByb'
    b'ph2jtuap1k7qKA5DiGfMRSRp7qImCeet3IFAKwzE8XvJ+7hgAkSKEFwRz+9dj2+hvrTQYXrkgYISlj48IYhwmaPy8/bEYtyv'
    b'C0xhcNBUL9xcn3HXOI3dX0JoNXJRl1V7htoKfnBlbeptmvZc3iKy5MizR4tQHryiMASiiXbmm11tuSOgV3C/Pe6oID6KhPj1'
    b'Vl0SdzVRex+lyZPzTCvH9+WHQDXLlA+LSDVtIvcIgdBwpcvS6II3sPVDCOm8JSRzj5xrFTzfniG0JGWr2XPeRzRM9GJSiZYi'
    b'x/qYO2i0ZvHxn0iDNz/PZthJXfJ+Iw2p7YwpIfJgT0P/EhlQ8fjbiV8FVKEWeBJV0FxrdHyzhrXaD7QYuRg0Iti27kD7z2uH'
    b'AktXg78P1acQmdAklasQ1zvfqRP/GlBzRdGGftPkW2YXAIEZq3HRlVnamTaAB81uyVV44K5tsgzLeKB4XKDTYwEqraJab3zp'
    b'QOkVsy7yhnod3swsdrdmnVGn1buGgMFXv9xUzRrPfY1Le9Umc79eQQh99hlT9zEsEOAtDWN/dxh1Yb4YHKoTQ6pwmYLrxO/u'
    b'PV/gaaL9kRu/5KrsKMrzw5WdCAECxBzCTWarLnJRwSMcLE963pccRvXqfjS//ZKO+WEeN4WX0AQ88I487GD+Pvgkl85B8Ig0'
    b'H0ZtvAstiX5gtnTqk9dhDjsmIs5QCB1MHEXe+6Fme2iE4vaPAr3x8kAUrefLCH/0bpMY1PeXqDzryGnPsuOPV6Y3cUoNRjAZ'
    b'lZd0uJRjx0h/ZIoXQvRiN5TnZ2PQ5dakWOyUjZ5nvcsvxaAF4NwR9JjIByImQFrsKEq41GfwvfTGZfqBRoMOYKMXALFtp2Cr'
    b'MaZnLdIGjAnJFwtUQvqVqxM56JNGJhJHk5SHpXKfX6iIhqe4+sjYuYPZF8mvWRGUi/L+vzYlMMzHiMTHQNWAPbkrBVOHbYWr'
    b'gLBUXor71YuJwovyR91tyuqIk0LtkEPEOOD4yUF3Iq2sGHoztZMjhET7wqtrPD5OJ9bJ0TYcPoYvnxwbnWtQJEpmBeZ4ofds'
    b'utWh+sc7GVIEBW+lUP7JDlmhnOfzc12GMhV1CVP2cUowjMU/z6Z8O6t+tpUzQT6tzoUjRbsKivwSVMs1QjJYIiyhDa7dTd62'
    b'Z5xnqHgBhtzC+8Cb+RvmfB90Hx1jXG2KHlxWKir04xbNq1KelTr/VTXo+EyL40KeOxYFC9l0I8ojvd5IltrH3nO+SRMGO258'
    b'UvwnEm55UP49nBr8LhLk4df6wux24DL3NC1L+uM1uGv71/FvwJjS/u7rlDo31mjr9oX7/vgf0YgMRv9egvU+QXTbX23ZooQl'
    b'Ffe74wjW8TwUzU3l0c8zfpFfTvnuOy38n0of0r9R5S9lxq0Y55VHTIM3pfQyEbAWtC54foEM4QlTSybfZaUBTjUo3wdPUAo2'
    b'LnkLU9sBpqJ423hq+yIb+/LaRF9ku4OuhEebrdxu4QAbeg06uhQBG72cP+XcSjOuouGRyEWeDpwtJ4UEEMUi0MBS74j01zdP'
    b'qKYnEAiGzxQykk2yvwQ+a935YdQtDesOJ3SXoSywdr7nE/OXBrMFhUlbBx0LW7oyacoM5E7p9RG5tD4KKuVBEZPgSLvCQgkC'
    b'3KH2M2bXqWeyA8++rANE3ycn6Ar7pcuzEnHVQ6XaKEmDkCKYow8+8GRVVOHzIGQ1LEDPANGnpeEoomyaZrm/wGD81DL/UzKZ'
    b'3L7eFigltOT2zfM9FqokYX/kV8NCw+vQB8ZSHFcGULfdSMCHF3KfiyPSf5pESlHnA9N0ItNMQrlyQBgZLRWGt8Ao2xEZ9Va1'
    b'frVHY0eM5Wv+DTKNDOSq6PtCc0aQ/5gdfftYyfnjEWcXgC6UTruZPzm7aAt1iDBzNGRYi+p7eazG8Eu/ldnbH5OTck7LEnJA'
    b'ZTurjo+xknJCNQIabWIJx7dtWmprChoQa9IrSgYEQAeuUEon+avdvzQj9w7Vq2HPTceXl5URGAE3FSOurCTBQvVvuVrZnEbx'
    b'qQaSmRDrBY7KSWk5j/gqCEwXLeKUX9Quuy1I+ZoWvXX/hO7waiPGI4RA+CqmnSDej9ve+qNV+4SPpg6TI96hDYzDc+u0NBI1'
    b'fXuvkbv+7zb0Grxo9ZysqW6CHQVjN0g7vayE/L6Wsmh22+mDdhKbXVbgWac8nwQVuyReCpiOLgnpmgQTCkTUrfznTlX0wgW8'
    b'CcajveaW9Ha495m0CmL5oaFnNZZt9MXiqsMuQ7zr14ULH5NoxtSUKKCSn/DB62Te1luBrnMPMeOYwUnmy+VZLSf3kBg+JF0D'
    b'j1xwXv9hSuKRNGw91vSveV0inBhUUVY9CWA6Q5dnU3kIFbbFBdPk555mGnG9uCCPwsuKeL5oPq99+1cg8gQSkLkCFAXH54rt'
    b'e9ACG/+elPr0AcinfR1XEqYzIgt7EcsF1HJZPp+7t2TQ4hZ2MtUOR01hCrsnPCS5GavRJtdFOWOj0x0iAFh4lebxcjrFJBSs'
    b'LA4cW3wKQYMQSHs7O1Ly6J9jS8fEnQxY/cuKXvHLj6/ag7JDegER6r9yonkil21Cxs/i90lj42YrN2C6Cv3zEnXrOS9tm+5r'
    b'N62udkGHgtlMjzWgoXONAFm6SKY/Fz0at5IVCpaXooX/dYxP5g6VyV7lGumcbDZ8pbHXpLevjDnH3jCkIugn1hwaohqMXKkM'
    b'rZ0n8eBHnvYusNIOIe/toTjoFR5n9MTSUfO0uu5EAFH0CCNWpete25D+TplqjRH0AbzuYLMq2rvi9ptEeIXm5l8jDMO3R3D1'
    b'huQIdH0g+CXxTfSoFu74/8Pwu43D22ENmH5AMlm5OqsLe72TCDWMPppNCbuMRQfD3AYNFw7hvk3XrMT5Hp8PZX5EdjvIqcF+'
    b'8YSOSxoexnpbiwgL+IcPxc/rvpJFoK2H6F3jRccxZPSvPaiezOUlp3ccdXBwArIjLpo4kJADZ9Xs5AaI/ZXV4oc9gXRrmpIN'
    b'j7wSVAONvkiti5DD2Jee66By83hSZVFkX66nFlebf5BM2yqZkp1gGSx3ezEF/at0lyDIqhZ0IuCoOPCq5ogSKROzJZ9wL6Aj'
    b'uV6EFom7r+6P7ZiRZy/eocWYGvh3y/vbVuPZC0y7rsRmC2sRWljtvA3l+nmpUBRjP3yZkmDcEt9j4AsvktBi5inKHfgxhIer'
    b'nmnQ9lBfMtq7zM9jEgCCecXNXaaRwPCM+f+QSpqOifCUIHeEP+DqJUBhMW5qve/gPli9203mqfXXob2Ar2rbOiY5TF2K5PNv'
    b'32sRVTeVOVSSYKgVFcEA6gJn97aL1bDeGCaBgWm/qFzKJU5+K4SoZDuery4roBdZFeHJhnAlQTmk6ZcYvNFMz2oi5+mGOzQy'
    b'4z3cU1W/Xo7SdUdbqPO0xBOPS2qZQH4qofP+Vp4TeQlymew+XunNC/ZLGb75J3JvE4jish8gRFgdVDdDaxrsKwDgT/Thw9x2'
    b'Qg9jZ6kVYdIjkxtZLmPsY/Mm3dJMnPsR3S05hxygLv9CVAoIBDjQ0L2+cQlc0k19U5tNxybnroV7H7R4iJTM3mduo6drXsnH'
    b'qyuOCo5+58gmUDfYHqLZTMu9lQBU4s34pV2h6AimI4iB+aLpJJPV5pfbLX92r2W5Vi4AJzIGR5vzxq1yPuMdwGg70PB397Uv'
    b'RSJCIcx/7hUtsyje5xIWIUQyZFO9w2njLWLDBcag05MvXUxzQd+M6wD3PAqhuYV/Ic10x/mGwqOfR7L362Cv1yEfgap7yYkY'
    b'6lD0TAIuXqaXKPJPMnmpJvB9FfVogQuqY7O8veEvE6vt2KVfBOyM4cdue3LzH2fOQAoMsBw2bF+M5Xo/khsCc94lGJz5jOV6'
    b'TD5JJG2ae/rq9j39w+6sQ0bXvanwSgyjTI46bfJw976kESMQUMjY1Gg6EEawLGp4ytieSLEubqR50tO2XqIGDV9JVxFHHB9t'
    b'hrGo6T3N0f7CYBMntEfoyeiNgnx18g4si+N7d1w+5LSK0yjBGDFXvsmMMQV615C7CyQayb4hJuA16/dp6lhRNgvOUGm7OYIg'
    b'GBDjMIa5aWnqDGxYRvMssvlS5gJ7UHaHtPVKjSVnjFv8aqjHUz82vg0Dw3k9Flb81tYEruR/tb3EDZ28v1g6rUg3DYNkkKS6'
    b'jOxzX21Y2qaaJuOh5n0yhAUEa0wvUbRQw3RILp9sscPKEVknsnl1k+kSFWHRxPkDFBTZlyXqMk1RLOhPg6JLDj3lrOryX0Yw'
    b'd24SoEI4nD1FQv9v8PAC4ifCdeSSQqg4NIwAsHqf3rjDCEEIdFLrchWFnb26OwkdbGfQYBlhZWxVtUcNYQJkAAGnln2gbxB2'
    b'twm/hWh+5mGnUHXzCCeUacfbQDAkc2mULv+PWK3It06KawQVSTj6LtLDcPyzAcqJ7D4UD/k4lv+HzUoX9fp1bWP/ts92A2T5'
    b'augEtvGEjpEnm6fPP/qhGu/SsdHbWPxR7E4Z1FzRcs0YiT0uKCPYC7FC2tkwQkaZXGgMYRWMtLwZ1JkWqhGy6QfF1TZT3OML'
    b'mv6ZRBZQNzl2QE7oiqmXyaRj5EG9h1RpEWf1HBmcURZBh9bVzPh+vX0ekrWxxZr/3N6O4UQoLMryvwhchLQ4dIDKE9n7RgAs'
    b'onip+eGcDFAmWgF73Pdl2W3dBH8CdkxLSF4tR0K5pmNvaITqeN8Uw0mZj+754MYdK1MPbn8ooN+XgIvkgX2FabweQQvfPI86'
    b'/gMUxDyaFxWPSVeX4wkwoSvbQywEjWcx/Yzv4yNZaDJF2qkVgfwDL+7Tvago0R1H9nBeLtO9DrFrXvUlRR/zjrrZ02l4eLvI'
    b'WUA32TMOVtxC9csSB8Ovksl1me7zzI3q8XxziVcRcZfLugYwTzunXksvDM1liR1DLhNr+/sjU3GC+iYdJXmNway1nynIgrWy'
    b'6X0jIEjF5m9DMnhu/BqWTHq2knZKhKkNJCJy70DooubULzovWnNHOfEqWYCpdSL64Lel8tJ+k6Ri6+qb71jgsiicpJSE4L7E'
    b'idk7fMzP0nragnVZVYGf8ZsZyaUi9nOR3xnP5NK8RVTBGpuNDblvaFlD/b25oGQeAJgUET0YLiDBWxxAggyrMjMjsCj4YW8r'
    b'pnApIY48zpLfnUW6bObDnm4rz1pA9/3omEwmtvO0zs4IGQ79xjMj6Iyo7YX9ttjIq0aUmHgdKTpt8Ev/CiJdrCa1M71lFh2j'
    b'weXkw1Vyb5vDD4jReAIyI8CMaWxY90kKcKfE4/0f/hVXQlOFBgIE1V5glarFjdrOdt9Wh4vw35syeq+Q8SkGIDYnht04bGXW'
    b'cjLK1DnnI0YpRQdZhY+eLPiKBWFkEh10Ka/n8nmNCTRJ7WuNyfGgGgqCXFIVe0YgbvJJWAjX52n6UDz7+hjDhwj4dRWjygaY'
    b'tCiDVYGJ+FFKds0Te3i2Z8XET1bR/o36OhRwhyXJN19jGvE4APtzWshHxDwrrjfe/7nwgGL1v2AWdWQYxybJf5PdujBISRsf'
    b'9n4HurqzbPsvpFr1Nuu2OI6BKTlpHdugMknGpOjKSl31+ktvnldCcw7YiNKdq1tyJSiGPsPnQD7aCWL0Nwxg7h+m5fgcoLEA'
    b'qTijgOJjnsOnWIHFEH/TpqWEZ4lJVe3FRYQ2oz59zCq8fwjIQ6v5C1VimHEX/BAEiplunxJW3HViTGNqYROXiQfkZ1WxCzrA'
    b'ibJPchl3yImw/H8PU9dm8CwGYHjFY/TA0yS/rRCv9oh/ZCsnJNlGnB2JxcE2Ds4hBmzW3JkegBNiItQ/2zmT8uDWWIvHEH9o'
    b'Q9rUdfbZyFIzgPrZ5RiGuMH1Pt1V6oCOwA5418WfaOqBxbO4VlQDexFrDuNpb7qiU7lP3jeCrA51FZDnoWITdFGI29YxFQ33'
    b'hpdWu+FpBrM866ydBazS+tT1JyxJfCeUjTraJ9ZoY1/C44qb6EkQB4nmYnUGynH9fhzV0mdfbLM1MCddHymZI8rGv8W/i4AW'
    b'03SEjkmfAhfIKQZ5SIKh6c0AI9y8G5XQLxgZKX4ojLC0qE+pDeb4FLTDSS4xjLF2zpa2UyldhsDxzZMVffGUdnTqaaBI3sOf'
    b'/5gWoS5DNWBHCgRYcKvfBNPEGYQpCs8Rn/K8nY5NhblKiGT2hS4jDSFPQgqhDL8NQuS1ky2M2yDhOq+FJkOogOpJ1BxI3VeL'
    b'sxPSMZ6UEBz0VwVt7zVz79yA1NBxebuwGe8mmXIfMq4DoN9+JB9N0jb9AU+aYyiiTISIVYqCuU7Y4ppf0hgswIaaflIV2+6j'
    b'JRAxKQdIRai+j996NNOkNLMHnyM2jFyhJQItP3PT5/0mTOZPYDq0Cg+1bPYzwOtQlKyOdO8k8RJo4iCGQqGqDq01pCucN6gJ'
    b'7OHXDG8IcSZCSd/Kv3VRb6OwvGt9yt7PSWu2p8OZ8McmWOvn2WRc4LBi1Hq8hye2WqK6OoW2cKYdCF0HHv3HBmI6Je9eNI3i'
    b'60646wD1P83IJJlHcDX8ehRg1kAcSGMtxdHosmncT/8P9cAVhUJTlGdQLSrztGMyiEgz7tO488Ig+FCh/aYdm/t4/C8kNrVH'
    b'1AFFshFCXXcM9xl/DJ9pG5F0i+D1N9NnRl8Fa5D/YGUPCgnMj2cqutjOelF6LFPcDLbMyoDmieFKB6v/JSSMQ/lH7anUNP4h'
    b'HEWAWsdDW2ZLk8NCnjjagGrWRGUK4hvd5oNERSA2JwwadyM3uSydrTPflRB/oO6tqQ1qdj19Lrr6f0FiaHT6e5R4mUe74rwb'
    b'AuSNWu+X7GxgfpLyNCitvg752MYRe7RK8Y3LPdmPti3zq2oWDka2UnIPTrgZpROeSJss3JpqAAepLcxgQUCiEw9Z3wl7W6TZ'
    b'I+wnOOWlUtWFEAZGrrG+9asuPuu8yu+jtD9SJiymDpvnuGXnL0KIgR7cFsck4X37Fyw763hIZKZnPLkzGdp1KQqzgaWSy/Lw'
    b'XLnhZp2YgriWTj7kfYIJ5JPJ1Uj8rmeKNhCIvX9OC9At3HsnbqQHAKdpF+kk1gJt2+gtqfpYQEI29DAVoExn8clsHYYaaOVy'
    b'9IXMTOvsoLSZv7ShTOVOg5KQ0Z8MTyQ7U4izwuiyB4AH99YL5mD+Vqdq4eAeRUUTl93doDoR+03QLONIyPW7ETLL74qq5Z5s'
    b'OCrf1Y5pDTE6g/I2pHSfuGEjqJ8wuhYfQYC153DzVHyZwGaajkOWP07H0ER6Yr/J0VeJIKe1ctPbAiwoS7iIdDMV7NTEBDml'
    b'pImUrcJ2JsRSYFU9IK5QtavW/vN6hKeX9P9G12bHrFNbkNWqgVhZhoafirYueIMb3pMBGS9XAFpJ9JjqBR50FOaJiB4GieeP'
    b'tUzaB8QqJHV5frlbFNP+8El1PhYmMRFlvjsmMGa+doOJIMvCbuQUAchbGW5WSJjMU9qmppMBlkP/rYsoSyS7v0BmWpAeIInH'
    b'8vM0Wbsl1fdPMPaDmEf/bHISglYXUb1eR1I5V7mq5gTCfNoWW/gpZ4eZr6RL67Hkj17FEqTdV82oHTdMHyM294NXIT4kG3kB'
    b'MD4O0qMUP/LbRTl1FOpZ9Osm2wcv00rVfY4zy/zTxc5Pc/Fqgoe1dFDPqT+/EXFtkGSFXoQFsEUzxq1y5sYnl3gD1aelBbIP'
    b'5qrjUz1OaBPKrZEsO5B0ccsxnYD0mKV6EVEp2SYFzeiRwGFdqx/zakA9zf2vUqTmp+ovCMuOrc9A09vn70p2kXpZBz+8vDJb'
    b'Aq4tjg7fwJIccnIdcIBgbAoJW+ETH+/fzfaZQhkIGp3WnPAGPhBJgKtqrpVjHd/KbPISYLUWtU5fzWyq1xrn+FJRHHhrt3Rl'
    b'IEF2jKtpu4RuaYMFm3jEZCPnYZSO5HN0X8Kovvlkq/gXlPx06P7gVgaM8F9jCOgzMudRz1ZWu+wTImiOPYWPEAxiQX1pGc2S'
    b'BYXaXIGkycfLeOX5uu6je8MIv1P/spJjFVKoPS5+ElXirI93MZ7AGnioRm2ERkiRFxA0MFVcySaiy2iaa6CcVX7KXyvMJPEV'
    b'cG311kYhiaoBlhYXr5teELFjOnIVckvBCl2qVZU+CbKTZqM2xfkhYZ4Jv6f0avTboXFwavpkTQC8Es2fhLXvxB4+rRSpkBw8'
    b'kbkyVoVDlrzLATorNrEsetFM5uWYU2u1Ti+K/fWn/pipQqf89fZXCg7OijJ474itNyYEqNtXhH7IdkVlCxpiAqlZgqhiEOmR'
    b'vbl+5L0EMNb7XEbX7pj8j8Tklc7TJ6Xejz+xY3xVkQfBswH6DY9ysmoZRp1JyUEwdTr7ydNcoKt0FQFDejf+ZC8qcOwvEb8Y'
    b'aCel0+Rc/K7ws37zi6bt2LucrY/FR/KqMrngMZKbfHmN4CpDs6YhxWmSTyv+ddy8Pfn2CHk8ekTjJd/AXMnqL/VmCTo5gbWL'
    b'FojeDT1qJ1gzytIXeDXOkNzjV8sB9NgCV/dhHEjFc/61l1ncXvc/A/2Fmtj5T2OvPGTMC0f855WUnNnlx5hdYz/B8g7OJj4l'
    b'DVd5i1k2Ojrv5mji30xLXD4UU2FMQIgKNtXaWjBvi8ECms5RSZu9Lnt2Gh/AaY+2q1jNlWqgDeMim0GJxKNmic7+RF+xdzc8'
    b'A4KHYi1N5DCKPwJg8Q+rAreCJp057EoFACAVsAMB5mIGYhLC7qHoZAJ8SbOvfHD6tRxx31G80FXbRglaP4MS4sBMH3BtVuFC'
    b'3tLCIU1nggVrYO8uUAIOBz9pFsZ7M/1jNDC6E1CF8HzF2KyPScV1rP5jS00a6mA4U/DWnxFehBjSA+yzdajZyj/8DTpfyZeP'
    b'BLJgMW5wlttR1YXfaNGHBAAcHDwSrgfQuJirfesy2ESeDxMJg6VNc0lmdOdetB0cPxyg2WwLpsBbLRz9sD7HnyQZDPmIZE+i'
    b'z9Tzd5dv5mgPG1GjQOQ731RWpgleuasLqFCio8mDjIWARYQ5PLrIfZud6VhdQOml4TeIJIZ4Wxs8+yGGuSoPeWWSqH4YqUGD'
    b'CN4IAhmrvam3rC4Pk3Jqm91Jk5rlJg70lLO03gNyim75dCEZKN7MJCGE1VwfWlYsLAautfk2t6P3lUF8224ivCUgqRJYLhdq'
    b'HH3IRnhtG7ek1p20U2NXWWXu7SO4PhMFiQnMDZTmBV8UZP63FzRurjq6d5yLk+DKKtOnfg5ckMfqrf/2KZxQwvu1QHm7l6dp'
    b'QWkvy7cpfH+QxfatADiyNOqdR3H9RorxoqKwbg/F4Q7LJCi9iIuCgIfe+//PWXYFoDFdhlte2/UjOq4MkDxdVX8bSulHp1v2'
    b'ay7nAq3In+XWA2WPdXT51jvQHC/mzm6+EzWT1VBZsZ4+zcUUsm0Pq6iSlfR9XPml/JawcCAy6DNzNUXml9uYgzB1oJg+95m5'
    b'liu45zGrYQn9ZvyLWZpVkkdLT/UM/kdG1Fufkcj9JhLXnLBeaRV+s9bqnbekr/6tgZGe5zmDF+ZaEs+H35ixhi2tFyhr6NqB'
    b'pqn/PEyRNVnsiekMcMwobTQxJPi32Ngckv5hzhsR1ekRUPGRRq6F1CSZy7EbCqERWJU4nfQAzt1uq7wjXgj6JFTcqa8YzkDJ'
    b'Sm/GaKjACTAgmlrx40TiujQGwygsr/B6duWV4jEOS1pjgpkl/eN7fLW1kjB9j1KGyYwRQsBpm+InGhHt7g5ZzQJlzQtIqhOY'
    b'rlyPfomMU4FcaQohAxaJJxWv8s0g/FssN/2kQpR/REKNbZ6WT2pLYNphywz5czMuoCH5X7d46KzxVVnXACOvMz5NzRLTByj4'
    b'ZWKWDEl4gZq4g5mttErg5CDZRic2GawomLBg713to4Mfj895dIJnRn+0fO3tVOQ4lMJWLABmAG9X6bSdm320vXBxpcHLMQcD'
    b'gzqG47R4tV4lvHpGoZha/WOHsuowGb9g6Q2Oi2+77j0qPaxFf+/nNQb5eJ//BSpuAPjAofAh3APYmIM9W8rXo/7z1a0C7lP6'
    b'rqu57SXkUYbyLXXBNUM9d6JC3EotlT1XfcYqPjRmomZRGcOfuGm+9X6U0fr2ArMPgXfy4+VaphyrVVqkh19RxOBsrpwcKwwd'
    b'6+6fNaOe0xUicyM7TrJ+t3bWdz69US1HxCRUYZkHqMW04nfpjBUrOlN1IvIwEiVXtDSfPWiS2Z4IAOgwO+bCaUUY+Zsg3Rnz'
    b'LFtTeaSkrY53yxrjoy9uUuNn8IKqEuefmPAR8SibE8bjMaUernWl38Hr7Us2/gbOpMuz4I6td10Ckmxp10aUpHkoOW2GH0c3'
    b'xJXAcXiptg8hRK5j21CrPzC8SBvF30YYVSig977akcJpVeJ5EvcLH53w9jZTnpYrlr4nUrdZJfpmT7q5u29vqoc/I/bxb6yI'
    b'mbpalrdypm8cDa1bQDV8iPlpyrNonvdEQX+f8OJGj2zQJmwuO0L+8rBP1k2juNDJ4lEKnVqi5DuH5t79OctifG8mI6O2QDbQ'
    b'ADvbxTFz9K0RivHN81z+rpmx2zXtDXJ4PQTrtj0GkSTyfWJqlbJTJ1ia+5X/7FJgRRwI8+8n8kuhkec3MTOQXVjefo3ryDVV'
    b'07AGPs2Hq2k46vy/cjszsGjUkMndlTtwwsqIvynuKTi8XlpThhxBzbBy3tEjurP2MrIGFiJbe+41fkVWXZDv6bLLtvo8al/8'
    b'Z0KbuYmdS5FvHJR2PaFTEOUokgdZxO6Nc0U3pUMJ3NWveICoo09jrxU2vpZNcAb0Y10R4DDnqYZ3d7hoTJeofi9Sht5vgtxj'
    b'JZw20lqj33xjOPD/svLBn71olqc9QjEQS7ffSXMmWOyqopFX3+/p1esBLNz4wW5RBVhS0nDSbrJRZ0JJw2MW1R+YJ/7SzZ45'
    b'okN3XPHJ+fNhgg4bLGyKR5QZwu/yoMgVof0B7T4Dq6BkL8K8nYCKm2yEn9FW5Djf883CwyTpzsNuC25AWTnAIM6XgPgAPDUq'
    b'Wv7WyxVbOBl+QT90PcsAoSsg4D40MzuwSfOC7YRNUd1Kmn3mS+6hrnQ782UkjbyY1f6KEJ0sQi9tt7fpKXaqrJuiP39vA3ml'
    b'5I/1bJqXUlf8mSBR5FaX4Fti3upRB70ZcfnQdjwlnmcGRj236D617chLej9aboaZj9fWYbYMwJzCsWleRadrbxEBELHi1CBh'
    b'74dh/OWFFDzV1ZQrTBaZ7fzt7GjbAf2ufoibF4QjYYuxVC3jk9Kkq7AXi9S5ZrB/CwAJROdexUeyhhwzcPpLdK119yXt5qCn'
    b'O+l/0+ruIk3I73PXtiPcnaXVIHRpDkzxyclt4zv9qSXHGJtEcWQq6M8qoiTguyE81G0Wy4Tjt2wxSMl5jjqZlHle36Egb+pM'
    b'A38iNu3z5gunHQTP8mfwFqPf/R5tZ259VIR1uXu2p5jCWl+ADj6gNhLbf72GZ63QPoaQsYwq9EKVhF3mgdV3gEKwBlqj5wH6'
    b'JqIViHsjcBuiS/1prGwK06PmSwitmQNjShNlKtS0mMYQH9Yd8pui7DjbDuWCUmm9WOTDT+FvNgc+eIhMP0Sb6cuYQ+ihkXgm'
    b'XxPFI1URrzLPrbyJLq08vU4TF7wTmnUZydNkcZhPme/7ooXakAWWvc9qfDZKUH80y1meAm/GAlOcGLOOSoNSfMl8x7HL2EHt'
    b'OUpFKwaH7BROiUrTrHSVw3HM/3GEqNRWcLi6/HMvQZR6R96OroX1KXlXgfvvq2RMtLfPM9R2T5g9+t2v2SLsFuYcB1Eo9AoX'
    b'Dt/Am2ymL6CO0ec9PeiNfDompP+WAkAZz3I3vTaRQDzZB6MQSVnBNCaer4pQJRv145R/xkwwQ+Z4/LhauOGZiXHTlqqSLjSV'
    b'RNRpELjVVA9F2c/m5m7XSaAr7EOJltHmgL4duyKGIQyH3TooLarYZKy1s6UffzlxA7ME2sDfI1mtYCqaPQoddbjdzxwbb4Zq'
    b'61ueawjbpwsbGp/v0M5dGnnlWfI08GL5+L4IE9S3/snKE/ksFReVM/qQmlT3Fou4dt/Te/eJ9YfzezNkyGPd4wTDZIUUacBA'
    b'gTQHJiAvZ/+YqWuT/7EIbiBbBqIwrmA5HWtoACaDRP2T0STsEMAC8hgmJ8WC3ac/tklxJzP/xbafg8oPEHo/D/zky1kQxDrE'
    b'Lgc03HlmmS5SmtbhgC/hc+G/YVuoeJEvrTasNB6x8KVQ95zj1GemcFDo7e51xm3UDCxB+lC30ymXraSXrPOKuXco0+rteQYB'
    b'Dwdzsdau2gN8AQVROFXutT4XUaO+gsA35REOIXQwJ+YJUoUGAdXOJFvMobJSddzHFZPhWiWr1+CTg5aIg6aUn0gKHS1rowT8'
    b'gL+9FwOaG5QpwWpx8i40JHgc8IxIdbDfanqkbwWFMyyYqlL4zSBzFTssIJ0CvNo9dfXTR0j61UPfrDOlwbss6kFpVjTxRkt1'
    b'g9aTNcBml1A2+FmBjN04kFJVyqZoJLl+jhoxzqa87+z6/xQ+TC5yG+uDyXcjose0lWKqh2B/mUm9wrFCXsNWn87b2P1qIHEu'
    b'ixsyQopAxkmN2ammLCa054gGsXGACO2ImLI2W6yEv3M+txX46bBX7RJ/UAJvb6+51PkJGSPTysFYUtrLxCQ7Xxd3TlYySlAR'
    b'Xvl6kBdZSBJf2zaA98O5a+pOX3gmvuXFIS+OIy4Dr34sSLU8ik9rxIfJ6RvbhC4F/tjLCTXQzrQ0p3PpeLYMmf3MRMvVR6n9'
    b'ZhAgeO2sgHGqVymQrKvnJdJZlrjId3NjLwtHH73PiUz0OWnVAYq/Jcw5PKcir8Vlwash5KsSGAQDpLvBwOPWMpfVVwb2h2s5'
    b'jW4k+4rCV/Dhfc41yPszpFEWdRNdIlbqnGChZjvOczMXDYIGkCSuGH6NWIp6U4OYt5+6ql8WHgJ0AifKzGDTYalnJrx1Fq7W'
    b'cuK8F/X5k4NnBDQ6FyYJvML/0bCIZe/QG/pQ8txQz6vnVZaJGB29FBAO6tqq3T9IgeylJHrCW8QKRvBMaUQk5IKIluYuNaGj'
    b'sxnI0gcqAfWpEkNhFCBz+bYcid3XTM/ug/RgwY7UjwH1OoaT2KzYiyVYtjSnfHTCx/wH35niuH6OOzweBCLF/i+GlOCI6+bd'
    b'9ZtBBheW16NF8hZpdsjspJpJflwNg5FRn1txtIO47+uJNlEXs2J2S7IUqnX019Z8FKFkkSzf0A09ozW1aPOzoDy3n+Tmz9pJ'
    b'aztyAGazwE/TcLjMAOa5BxUrw+18YCQfvEVIk1bNZ45RDFGBmdKCa3T3PL7G1NoFOdmSQSm51CVcY26TI6UZ6XAaQYBl1+7h'
    b'1KxqeepthpHLwWCkEcriVW9aq74hs+j3W6xnma9ePNjcCno5p+rCHAIvoZxqtSzefLrR+zPyR7AcQX+8LXW4ZnH6Or6hpk77'
    b'l0FAjBIXQDQ5E6M3SFbgKpOVEANiBRPvB6pDo5dMILvfK6/oB/TbdF+lBqIf9ebEtwCNXsjxEbMdLbFDO0ePm/XZxAYB5CHE'
    b'9u6QfFe/2Sn32ixcJoYnXqa7LacsBSUZWKYdT3FmjsExXHM2dJgE9T8lNSy0kkzHAXOyODdbhoo8G1pbgoufVfg4u4XTZfil'
    b'Y1bwfNf49gEZf/FV9XUrenCvy2qbfrcS9x00LfRLFKU10hUBF6eGsoapxpGPlxtieNl1o8xqWseU7CHBDyp0Es+jYYzFHm0w'
    b'QSTBcdMVTx4XwzYAkUPd8Np2tEthrNyqV/wLreSb/N7yRqSa+k255HCq8Ut3CSz8u5DraLW4uaK+VBXa0H7Mu+7H5+uWo9wL'
    b'odYfYlzsx8hRwANH/GgXrlQDXMDJ0KbOsAgT62gBMAabPSjTEM90zA8YNbR4zUg6wzNaTTaC+/CsRfwGuqAJAIvDDVXJSHnu'
    b'51MrlxX5yZg09+lx6KjfVkx/PDdE59aC/vKSfhs4MY5JioeoUKVGyHbVTCmt2yzoqxZSidXDLXjwnNtWto2eHvRWTu3lE1Ng'
    b'8dv6FKyGSb2h7euT4cHxiR2KfiqHfD7G/j1wPj5BnLRbnBtQ7ROI4yptcf6C7L3BhgoXuvdBOFmcuk+UiPR6HBNzGh72bmn8'
    b'OOxl/9G78cWGQELgliD3YHOudQ5aRTw29AAIBb/B+WdygvmS3ry4wTwcISEsduX0JpfM2NPMnuLJ3Z56LodLyjaSTgkaryqL'
    b'yCoveMFtfWRqy/UaRPMRlogz+kE3nJGx/I3GOcDuLoeb4B0c+brFoZ7qiGcJvG+zJVE3g+SKlZkh8AjDhVcbDEQZvhUoJN8y'
    b'8e3g4pegMWujnyP5Hgz0TqvwoT0v+ZsviWF9JPgmxLKLWUkk5ayTygymXVz9M9q2oaVD1xhj4jlz7bVnTeoeT/dhjWCkKGvL'
    b'j8eFmgWpl/DuRfiZ1u8ppYPbLEoIXVsBmf6/ExzbwfQyusavVQ2t30JoD0oe4/KzfY6ZUAblFSTmMf029VmbHwuIkKPfhNfY'
    b'Hn4IwoHVelMkg0GSpWbs5OzoOGxmbrFLUTVT8k+G5NRTM2DL1fjgPRyrt/B93x1jTwx0Y9D4cia7d+ErPEd0vEvBimsbGhkF'
    b'r5qzIGXFlojKHQXUNRsSmbqOtimRmpJa3t/1+0AnYP/qUcFAJ0pX6BTDNdZIiiJDApUpQLxopVN75KszEJqYHdn6nnRWWUh7'
    b'+XtiBnaJxApyxcI5TMTyEG8aVYk6wP6/V+R71gaefz/EZiOzlXHVyi9f6QkS1TiexN94JjxS3mE6ICZ7r79wZzDvXTLsi2VZ'
    b'phsUHwQwH65a03mXVqMyj3xaBjccqE4dyfxRrocK4S/pLVLvG/Kc0sfWKE3zMnIGdgcG7qNtorEYwww6avZjJJAdsm1aOAJa'
    b'QXIry5hiF+bCAU295XFbMYxOsp0NcG6CU+kkE7NEwi8gjLqZQzvTbIR93s0W0PThPGeKlY/lClLPMqSVE/w4W+cIxv4BxaIb'
    b'WlLvvA6WLgaomU+LnfuRq6Oa4e7ARajsnCkafjz+4AGWdy0Ry2bmWT6urv46QPu0lE2wqM3CY2jPiWYX6Q/DJTtLckd0Yco/'
    b'2bu1HSeLCVJVbkC21F3JxRlHRjqMk5aG/D/ps60vXxdIAidSthjQjlpUpnGjLQSq5tA15dw0CBLXeggb+aOGwFEchdpfy/S5'
    b'eTOWr9WIo0lBVfhjpGrgCSOY7BZk2uAQRjRYWaMKHDQ6tisUJ8/N9zn7SK87HL0hMJWjTD41CrBXfePT8Ar1yEdY4NCwUXbv'
    b'vPr3lxrKuMJV2V7UoYVdV2ILoD8+2dpX/aqMh2RHiRvWlgWI8eV+NA0kr5jKuYckx4y2M+49sZI/NRUz5IEhHoPrUq9pHCsX'
    b'Bw89M94L16fpYMAIjvhEQTf7ntsc3QYhPazXNw05AIvO4/C0KZ151zguUHZEW7F7EmAEIk1C+lT2tFTVURAe5cBxLhL3ItLJ'
    b'mUMEh5ix/aoKNSDdVRsq0qSfjOcSX8gsGMjy1R61atHNcji6eMsevUmtDGfTPokF16/rMd0lfxl+zf1JGnKMBNQqYCinrVZx'
    b'fqSH7ZreUqFHK931r7QssnbcxzWqRglINAu13iLFHMnDM6+LbPUFO8XorXNBqHmql2KxRavGCzoiksVdWgXqLiuzXeqPQH4W'
    b'4vKNHQQXlyevyfxz9VLYZK3bwSFxiMtQsiW/Lxl4TfL/u/GEmu4cCobnJlihYWtkUsNjt5nZmVTOS3F9wf4JVeeIxdCi134H'
    b'cez5VgsMzq3aw6a3HOQHOg4x6RudD7y2vMVK7BUdEkzAu/00185GQ/IgpG+l5HJAUlgBC6T/aopQBUuLVLTCikKfOkph5Eix'
    b'VfJYsGBRY0DKd8Od4cl/SnVGjTVdYAy9cB/RJZCjCFGgPPhhye9iez10W+vrc35vZNPXg1jxQ3glITLZHlI3g6eEDbFdnL9X'
    b'jSelgrOJQyhNLmw8T80JJbs3xslvMT6aVLOHPCzd/ryDjI8BKxL/Z61v3/mX9SxPMVLrCKbYbPoWjcfCfzO68LTPrTWbFvHf'
    b'IFb2k/i3cGeCW+Q1kkxjNH2jQ/Bkq0X8HovvQeMoTC6k/+b7LqDkcczY5NYXWAbVmA3ECf7aVexpVZWlfmtyufah2SJ2Iyma'
    b'yCLqaRIxF8X+3OE0kh2LW3BznABoy2qqxZPjwYI+Ieuyoc8BIs5x0R7XoubfdWGJIIqalIVwLeYeaZZVi7nREhwaRvJcQ+Ax'
    b'ssiLu/DIHKIIDSxyG/pBnHq8vRC6OvNVl0vdKZZXQarJBiqIhw4WZ118rmGZXTFGI4lfomyeD4LpL1ACLXW6v8SHrxEp+s6m'
    b'p0c4TSdOiycF2zI4XiDrS0C+reNd2wLah2JuRuHmIQ+ELI1Nmv+ZT3wN7It/+6I08S0NYlsBWbO4qCPRb+86pY3bshwDy7Mv'
    b'JtHY9l1ZQNJmFcE0QFBVEcfp+Pvj4/KOIOS3+kDa/vka3WcF2KzTvW9S/iuE51dDBW6MHkwm11T0UMAKaH735q29t20vcrLJ'
    b'HlviPxKHHEG2fhl29ugmvSKBOy0roJ053selZuDHBl0n1Zs6+bySOmoK7vjTWPMIXckDVcsuFdLRECzj7bTbmnyPBMURzrzF'
    b'3/B+Vz+pb7b57JMiKdoVIqJA/QuWGy1Zy4ZjEQvk8AwL1W1R7/9+nQIKDagXpEruJ9uz+pJPTEsUCwcjklbzOCVFxqIdD0p+'
    b'cFdwTWdOQcbZcwqPnSF4+QeCjdo9xviPLkL99VwSUKy8ikVTIlzDZLBXn7mT/WZQaeX2nO8Fs9zBzpSVv9xbN+KOTDkqTvj/'
    b'vJYAHy56qsRwxWnnuzvULo966QExca42/2H/gT5HVD55xH9NRsHPkza9yxZCnBFo/G1E/VRryarXhPtuiVKvK/FI+sQVuWU8'
    b'3c91YFmRtPWzDCpjrwnRDqW0N4KzY1QfRgEUI0+cQjc03VjE00sSTvwjYCNm2K4r+vIakXrutdSJyiZbPUe7wsKCA40fl5w2'
    b'3J5TRIvl17rNDY3LTD1KvaKETnkZDVmfnyktXJRkdVm3i0p++2lt4qNxmroEiP38p7tOvJcqMlSYdgzshefZ68VcuyMjdQV4'
    b'eEIOKxCVNrLtxWDeS+1b/StoqBl3MqWu6IdHpYaw5GglPXzWgoPIKIvi7zq7/lV/pVAAkx13k75PkFhtqd1wt/hEheC2OpTV'
    b'SArMPYALUVEULY+/sEszjEO/bkJJYl+ZZnil3hBRstKUmA+8+JGTqzXrZeSQj9qBtQ7lmD4VWdZCdKZD6LOfKIOsbhGmqOqn'
    b'J1U5OuuVRJ2e1nv/hiY0A4fxDX7+CefwQ5YLU9S4svmIAoT2glbsIRIfdyPs8fY3EARuVTPbNBrOGyqgNvmwONnf6LAHRqtZ'
    b'iwnJZBHH9YnWic9DbjOxhNbKsLx0Ki7MQ9E7O73FrWbp0BpZ3jmGcCEnoQnuhGpyawrCXhtJMk6tLq0eSPSNknBrxLqDukCi'
    b'TO6SjgMST2A50d66Rx3OoabbtRivWFEvG32TDng1AoKgGaDw5pTJ/eIywNp0NU1qGt9t4cloDAq/eZY54v+V5BJ1+bRZ0dym'
    b'8Dm+ndhiqAdklT8S/wy3xTi1N1NUq1pe023fogvjgOWTrqmtY5OQ7BikEU39QWOgoRZ38WR+aNft/EAgtkZv1B+llDJqL3dH'
    b'1MAtvmR2H17DPED4D0UO6b3bSnrzhRoiikkhleXOlqnoOtIKSj6kqgRuVjsj+Wnc8zehZRlDkB824irUL43SRkA3a7+VMywO'
    b'C/r/yNrmse0E3xOFRzE1PLHbWUH+Q+R2eh3heiPVO3Pcs0RICUuHncixL6VzyGNMy6xBwwAw589TivqcfWM14yQ0uzXjM4PJ'
    b'DSwSYFSSzEgvBFf6mSkD0wZWE8uv/iFBA8py1AwELF/s5bSPkhogKLspiMZt+xx6QlojeGrbt0zHRwRoymWaSIej/nUfAKC5'
    b'4bK3YmPTT3e/wFHr2TOmjhmw6v7BvkHcPrVV7gUFc3Dp/FPOYizH4+3oyTBfliqxc1UUcWXFkXRz4aQXstAGWhOtUiHsTOXy'
    b'QxfK8dD6PbZjOlK4PB+thMUzOyBYQwrUlshLANq/TtkF8y1PW3+pXXmCvR9c4aJI3Ge22oIbXCw3t40ZCF6gIp6fFIUreW16'
    b'HI3dgm619N1NPorhOTCJN49bQcPCURBDhI0U0s0cO3BldBZ0SiuEz8r5lTY3rpvAS5bJe2DMrY84zOJuMLfhp1b7P9Wm+PrM'
    b'e+2TA8FWkDp4QV/MDbWH1WH8pcDvZ7YhDn0FKJYgAfAG6c9NwiAli76RevrtTs9g8cdYu0oOqzNUSLBG+doRJ09B2Sqf9Czt'
    b'gLzbjvvrL1ds+rCPm08xqgYonsTdjfjUw3nrjWX9xyQZoiAx03p6kqAN+WRjm60LAZL+Vnh0eJRRlpow2+TU8Gst9+n/Ktqt'
    b'Rh12sT/wjFv0DJG9RgtZZL0EVmTPgUgF2tS6AE/cqwV9OABpIaheMZtI91x+aXu6EI3QjB5pDpoACpBlGpMrxRl4af6JT+os'
    b'6HAkwkc2e2KE6M6uhR6Ktjm618kRyPNU8i1j/TugV9PNo09ugBuy0QHiEHODYKlqKUXC/Qw6uOjMfHZsNhTGBT+etnkgXV3T'
    b'bfzWEHTYVfKFqLTF9lfqlkNb5/nhZcKa0PAnwG+izQnPRawHUO8cq/2O03czAaV7kWc4tGRIheEO5Gnzh/dHSdNsIxn+7TMf'
    b'0g50A4pwuHnNKh6zIgshkpFfITGpUyccAxa1hU1L7NQzHKWQR9URz9ErTb2rLP8drl/IzbNo4abxCcQnEaZCeby4h9q/SzSC'
    b'yAiGGymA+IKcD33MSnPKEoCWgiuwJCVNFywVezf3RC8zwf2O5LbFqP7fruu3hTGp79OgEIc7IWL3J8vFHK51aGaZe0XvlfBy'
    b'ztFKLgIlQLArqEPTUu8viFkuLbBTqstrYgFU/TOJgj2bjskh5FWqG6kEyNOcYd+83GelD55UeCNwFF6Ssh7uKlDpOe5KGpeX'
    b'lq1abeJniTQS1aSLX0aJIgIm7EB6iMsQpof6wu0rVKLl3mVYPldn991sWZ525OSRjm5Ed6A6kEFX/cpVU/Umv04tKjguO2c7'
    b'l2kK8swlwjhnASpATjU9db5OIc4gLxWiJaCrUXuhzYrov1Kv7c2IBV3lSVi4s6+BCEb//nztYKO/UA2+mRw6BdjO9L3rIEKb'
    b'd49GLhBmf3Ku0//AyATifX1FT4cV/NyKGUtk61xvUQ3SlJUT7Tx178ctNjWKdIZM8WJ/5n11eVWVgvVWKrxAthJdQ4WCnwym'
    b'q28Z9vSWn9NWoR3fZVQvlp3b26umr0k3lLrAdol3Sfg5d28gXTQqJ1dAmW9rGhqYtt8eWPJ24avtHSToq0OVfxjNbllrR/ER'
    b'f/1o55zaNbMfH0PHP2rJyc4e3PIo3CMse65MOCZzWgPf7vJZnn2Drq5tPre56m348rXsmUw5cc/4RZBO1Rig4NbghBnW3MVQ'
    b'E68NiHnB48AXgDQFT/2myIT2mLXShWoU9QJ5loJqQW+0YShA/hv2UFEMPQAtRbOFuElsebt+aGfc46D2igA5Dm9hs4rGw0EZ'
    b'JBekj79OaKGgpeWc8VSJgYkbr2AGrK1vbh3JFN8eAtBzYa16FvUjqhSEmQFBO5XELPdk5QU86rlbNshWcmCnWRUom+AgFqFt'
    b'hGi0OUs+VKE7Q+Xp8BDysopVrLyA2xiBodwV/NSPKvI06D6PIROHcJr8rRxA6pGOBhehPpJ2jxV6IACw6Nx8IApaw7GQ9lCx'
    b'1byPl3c7Vsn0iYCXvI7f2Ke+mXQeb78eNKTG+0tBZ1EhuH1M3AgMa8vu5+qkMMsmhVm2vgHdh+lMKJkdDRPchH2NXh6QI4S6'
    b'3w11XO/+AoT0TkKk4aHu5no/HP+BKf832EYlbB3cYKnokgUJSE1wIgiIXjbnt7VKZ0cU/7rC55rtPJ3VBgcv+Gu5MVw/cJCf'
    b'31hJYh40gTpuPtamvYOSFybCnIJ/6r3IV9JPXtcLxoiTMj69uRTpRPqe69+gNPkK1KG236UnFnBH21Aw4KsghnTTyWaLTzGX'
    b'LlTffb1c4n/rJIn6byHrFckmf8XLBJ7wAQuD4wEd9avuuMzoLiEbSnwP0ofRIpOdqgI3LJladqxJFFUScq0kWuexlXHUpRHJ'
    b'61r670XzUjFtWL4cNW/MiUiPhoagr3gRR6I6zz9l6Et3bXPQJjDvrMUALyT090fgIjwgMtqexchvamvYekT8jXT4wQXo+sOG'
    b'8WINSvsEI89ndRT+UBFWk5uLRKslijQO+zd1qGBRcdxr3lP5m52vRjEGsk6kbzir93YTV3zzbfyHUuqqJ9kkPG/utJQ/cF2J'
    b'DY5UDDU2XA7SpaU4fdr2i+8asquLVQ4PBl3N2TPR3Li1PH5RDk1IPn0s2tuIG0lLf3Q8Y3k9/SpsT/rN86SeC+jyiiWCBREV'
    b'qZVMm8Y9HAIwqRGcDxtn1+rng9+qGlJ6X8WcTH5eC4Py2hO9JLVsnYaiaoVxh2K6eXWfUypIncHxHKKr/+g6Cpg5zVtbo2PP'
    b'beNbykXLAxuuphC4CBQ8BqAD7jfNIvTGWKf5gVSJzLCrcLAV6211VjlT2miKIrRmedn95O4SeVG8mlB1Vzt2Qg6zWpAkxcF7'
    b'O8Eiu+zvxbiyEtvV3nYwQnNRIz6AJAbclooAlVs7DJIwWNjs+SnzKdfDJ/uBTegg0v8rvibB7ZbTxNKBVfaTU/jsQx0bXkBQ'
    b'sltJiPy822JPvHoGPFhdS+bkfuA85a715BF4yGXrqUpxU+QQjwdWDY+2mF/XB0ierjdpRVGZ+MIwdSFoqm69kOeskUVn5uIt'
    b'I9ieAAAV4QwDga2C2tfpZXzCjpC0V5ndEeau4US//9Izb9BeYsoloEAtOCIocJXVHaYzy/BxYhTIZJSLnb5o4itnZTB7T5az'
    b'WHYs+rCcMRFHV/cRhyYcCnrknVtkjgGulBuWx6FYZnQ/z94GQhTC2eIY7jpVYvPsL3tO8AvuN0UAeQqc5QU61NTuVH07FvQj'
    b'ce1xIY8ro5vJcPa/iWmF/P0XoM1nw4QV4TER1OybBKTJm/YxPGxk0pVGiW8ahuIiguFzhWr3R5BSaGIN1cxoT60T65SzewYi'
    b'2X0uzSfAUwV4DhzWxNLaru2URc4IbdN4qY7o/9p2lSEY1OIKRkFltmfuBLslYiQtndGFR1B+nY3yQTr+yBzsOQky7y+NxvRS'
    b'Pi1QXxaaWbhUqL+ee3xAZPo1fkT3R09o72vPDoFHYKshPMV+7XOwP9qYPFA6vAdz8bRJsGed3yAl+E6tzFZkeybyECcVPSw0'
    b'9rCPliEgmrZ5KoewZGAw3ZTUv0pBkfjIf+JbwudxPP1yXuLtGdxeb/7Uy5pRUdggx5pPzoZ3p0g9UlGPlvpYYuDYvbp5yrV1'
    b'IPsDGWwCXSP+i2jQuLkzdcMW8dR41IOXwl3/V2/BiKnYbnephPlBTeAyeFzDgHz4u6hZlSYjZIYqcq5+sB53YF9J0wWIxjNf'
    b'SjF7QGEMIXhOor9flsQPjCpw8azkAmO1ngeDZhyIXiGWoF15U0UYfxCYs+Nwsr+5MlBwXmffr0VIaSMNe2xqdMpGPzgnbpAh'
    b'kvJq05s+3oqP/gcMA+vt0ukT3dPJW1zMsxm1Yio0jPx2If4ptXsFadv81OoOAILFblg+qfHrKBeR3QrQc605xJpbtAYKv+/0'
    b'LBJGwulEZc0cb7h41NwZMj2lOEChjFLAUhafIjrBzjpL0nXsRkVzfBs4Cawg5zrVpOjMBuhhFa65e6gDHHHsG0D5OLpP+Go6'
    b'rUuY1KZF9Y3AKa1MWN7hXPS4XaLRnfgW46l1+8XzufhhyDP+FP/aMfww8Vih5RGLNtWN3Dc9TPIN8dB3ZTRvMoCtUTrLlTAS'
    b'YO7OyrB/Xwym5rtZSvHQuygfhUSGJnk4Gxb2wvz4rcRM82KVcl9+IiBaIYfqKp+2tXwFAx0ZLSw9ZdFuULGPbxrWhO8AmUna'
    b'T8yN0utPZcJNLTpDkUUmeGlcvklv4tcs2Jup70EnK9xbKgaTP4yyP0RzskedIxtSw+slVHidgSa6ke2+xR/OUnS8XMHNUKHy'
    b'Uw2dHejqNrVtFSrMGs+UpTxgxYAQz6xjhV/l2bPHt3CAXRh2TN2sN18MZEGG8pjQWp0Pl9wP3uqhjg4i0i8GsC1oTRVVTluM'
    b'yre5/gcDoAdPVsWoJeaRoCacQ7xdz/wnfeVB4JukCavZAoQ1y14HyVNMlmM45PZ5DZY0n6S/IEyiR9OX7w7l8DfmuSx1CwJp'
    b'q6gtzWanTMNvrBftYZQud063Rbof9ZY0eaTU0t0nclgb9l5NnaqMNYBXI1j+468fDrSFrI8iKImTm7hei1MOIqbsXvtt69Su'
    b'CjxSCsNDj28qXpc7AoQAayTP7DnDae1KcdZYJ3QNGtau48WjOfDHCJnMjW9eN7hgiHDh8+7zdZLNSQVZYV6MCgF1syamDxHB'
    b'Oug3ahl8zTYlj3D2XnlidiW5RlZAANc9olYj513efyaG1NajXthpOGmtTnfZ4xF68TWOiSU28MmUoIANzYoQQ7KEQpgqqwhX'
    b'jvj3FybOri0SRWyl4mzijCBjh9+OPxFgyxLl83t80JWkhECpSF3PN0w9we8HD7BgP+aQAWKxWq6kcKDgGvAc3x+PfDF4l+1l'
    b'KQW8wD7KkZrTfST3z3ADmM1aCFtTZgQKQGz3SCIn0Y/c+6pX6YRJOIehcmkA8dojWn646H/rgFnf3ArGipY0wWdyCnVBdx3t'
    b'LshvI58GrnsC/MJrXWkmqHec2JCYyaLQ0I0FTwdccApPvKDf8Pc0woqwN4HOngPPSmVH9/tN8Wtxiw3Rkue+QBSuxp4l1yC6'
    b'6A3ZOyp0BBwX++oiX9SHqzNBM4fyBRrlrr5RIM36cBr+Q33uOHU/aG7GswqgikutmQrKno7d3xccj3MNTfiKldtOdr+k2/Ic'
    b'iGoQmjzkF2wTrLahLW+1jWtn7NP6HEIntrCe/eh0ITNzV2iUWrRyegyAzcoELO/wrXStjOEoRNYKunagJk6w1V2hfaNy2KKT'
    b'XfMEi/K6K9kHrNnvq0K/Cf34nsehOZ4BBeyfAKAUn7d7MsF1gDtTZAgYcRbTcAiXFITFXV9om7Qz0xUG2Si36DC9XOzSpf1o'
    b'ZvJxbbrSL/Oetep4DEJmrMx+aeB81IE0h6HuST1yBPGhicMeqln4FKjXAdMKoN9T8dd6LfpDIqxcsf+6tlYHWqUQB11++JEB'
    b'D42F4o3jH4HdY25n7b4ORfFv2n5/oi/5P2p3vomeebUzAf6JnHkDM32S9L2J9TTq3FINZr/ROpBQnpdSKwBA1tXFoup9eFIo'
    b'JoPsoanr64p8NinX9Sg6yjDQTFlA44WM9cxJOXEj3IcKT4OKelcZpahWWLudz9a/Qdu6FkYNPudrBVr9/ttdRJOt826obyrr'
    b'20sq6tzKkeO4RbA5Z+RO5+y3eKam4CjsqVLTLGZIEj++YjUte/fsO7yVuw9WF352Dun43jJeJCDDVPcbM2mJIAoktdpYYMVl'
    b'fotvRyvt02I6T7A1Nl5kk+2xeySQpbEfnPZmPS2e5cTtR02gdOy5jcsU4aT6Lyie7px+5xnyC/ieXctzkAHfPJUxbJQKOO+n'
    b'Q/6XI3NnNe/FsLfZswVDDCW7KPebp5/gBQx4QKdH2aytvJSGOWU9d5tuggcwnwNR74jtYhK6AawGVKXu6pDwqv1+MrT9yflF'
    b'6WzgIz8Qv8YXX9NKkKRgP7XBvFIl5EyCC/xQGsHBdjzmYr7XcvyAkxk4Z34p+PMAwnlGCTIHJupSHEUfxqDAmU79yMZkWbIl'
    b'8IJPB9nA96Odr0D9Gpldkkw3TOceqzS+/H7YS3v85dAd8UwjTJwDCQ9K0h6umqU/6fyZpBCZs6rTEdRbFydAfaq+992GBLUT'
    b'MCGEllOpsUeQRzbLwxQnxq972g3l9+gUugYdzmMK4GialcBeWHnuytaayozOrLGUYyPMksZnKLxUKUjHDTqAGFSpCze4pagO'
    b'C7IvqX6f1pXEGJtybuH3jYHofqRA4AKAm2ciARDXoIXCNR59OzX2crorBeRrEPTyJ53IgjIyg71LbRgPaejnuW2KTPBSA2KP'
    b'dkzURpLa0M3sv1akMkFo56ZHSZyGN3Awm3opSjlTim9TjpxRVG5aOKvwDK1my5P1mUG2iKiYwj3LxuDRMDjXQlWreFL2xJcH'
    b'KhwEkB65kxb8/E52jm/WzLbgoYvZ2s0D0P8D6XdDhMVThGzCFRPRrnPszNC60qJYRQDf3DRHYXQRgRyquHyZ41rgVPWdKQNc'
    b'Fz68h4J/NUyCnSHujyBUMA1aOYt3nc9OZURFgjwK3h4MW57DnRVSFYq8XF8GZReJYUhkOXYtm97FPNHCvbD4+ZzucbV495Cb'
    b'R03e9WXPXWbqlGmp+EyydtgAArqBWdMeGpMvQ/mswksx6BnRVQz+lQzfnMrgx9IRo46+lzhkzSF6iyEy1ANQCgRlQt8TMncU'
    b'CexO21uJI5OqfMJPncM9/Z/VWXhpVa5XBthryaw5yWxhtr//b/Cnn/+kFbQA7HXWPP/zmW7ci1SrEiffdXmrZOpqqSilaSHV'
    b'divG2+MbPBzByVN+P7KIvLZAFl5UY9ut7LL6Tw4Is3/CZvSkSWZ7S/0lz96vseP+peMygKHcyFMf5WwRJnFzdPoebSx4ZJ90'
    b'9ohv7Gnp2MGBJotL9QvVIAWgBZGbPBS/Xd2CDmD2muO4ODVxxvS853PmBtyGKSnBaBn8vpxpSnvMpOy0tx+Y+xOraUwN1h+m'
    b'Vfy9Lq+frIX6ZJzVh/R0/l907MOhL8Q8lsL9Eeh6VlidRL4kRJKX3kJwAOIULpQHfetiMOF8dtl6LiMnHRvoBvHjhkiDTh17'
    b'zobTF/PwWNiz8GPOmYs33mATAILQmHCXK2Zh4MNIbEvXYVXaR4pdVXHd6MHOX9MnZVRimMk4Ps4MVVsLTNoZ74iLEc7RGcKL'
    b'Tt078HiYoNL24JuXI0LaMW/wByoBl6uoDsJC3qQ4YNzvDNlSgCm3M22zpkGwp8uNk5guF/LaH6YWcmwCJV3Op0RQbbP4dQBd'
    b'Pb3ovplBZcPPBxY2en8NljT1VUBjeeoSZoJ8SmQE8ZFZJE3jGXFAuyA+438dCCXDCEJD+Mt2Ci4/ssAWhJVoKD6J56wjmxHo'
    b'17IIXyOxxtfkycV0xcOjcUT41t2TSwYWzHG5txjZWITGe2QchjJQLeRGNZozpG0Ww4xCleGgjmGPQPrOnOfkNw5GlyZJh7O1'
    b'lNhx43KwmfJazYOZTjj0VvpfKRZhrTYJfld9IoxRJYwwWugn2CoxZcUSexk5L8GzPk6xRCxer5gBRKOO5MrmaRsef+jxYwvm'
    b'rtNnAJalsJ10O7a3qNljDy1Y8aHOAjKGWR4e7a6pyvggsRDCNAIhfpoJvApUr55uAKyE0xkXu1oY3/K47GUA3rp6cGQmVPkE'
    b'zf017ZoKGrejddXsBBQGDMkwfE5s8bt3gRbJ6o2yeVxiFvno30edaJN8QbhbCx28yqT3ixDgVM23DTo2nCqn4+vY/CQUuEGY'
    b'6QSiTGBQ9Ksrm5QjaiYSdLA5h4re37oaKzDZFABVnG+/oFGbhpkY9E7hyfEYJ9/ayrBNb1GCUZp3c6HTLnVIbWHaP6Fy71K+'
    b'FPCzmaFEGHHPtzrL+kYAwypY3kaga+xKvbLB1NvVbprSBqLvc+zMCi3h14TLneNBTNqUwpYb675b1JsUmU3iFyPu4THnvl/b'
    b'UB9fykVHWTk0hJyPdZJ0vJlpiRKjqWfNlW+keqyAObziheMCxAgcKQ7KNPh53iY+SdziwdUAaBWoWcTaPnqaiLNhQy/1wec6'
    b'9msE7kLKcbBT/nh22cT1NU7vryQJiWTP1gvTTdPXERrGmvy7mpaKtcpdq47UTl91cGq4vLREdLtR5imTlnADKCtXTYg/8NCm'
    b'u8/QPQonyf/HLSmh7pBOcbYHRRNXsu66TPh4iwjdk3JomrquHDDUPa5n7KswuA9YTrWdlp6VtH4JtLkEysRbEvjlaV8XBuml'
    b'XevVTxFJ/jOG8EMWX2mvF5bcHgdFPk7/2iMT0v5zELZjuupYqQzIaTs2TlIW5kOE6OxGRTy/UdVOhFg/yaxHXWXJo0qX3aHF'
    b'qavwDO64na4Z2vc6XmK38b1NxtH2VXUFN5KbMR9FPyuJy5yfXbflzky/wGXvT9nWajd54WtJxgCkUJ/jHOxUcB8Sxz3YOzed'
    b'v8caZw/fD/8Lf6ULEMiG/iCnzuNP60ZEhUwiHTfhE1KyDcMM51K2+ksMKJv+DLhstQUiL1cGz2PUBN1gIhiA97xCV55pvHAw'
    b'DrSDB2ECtkw1X+USgV1wLO9jT+4bhwrhZVWRVSlDk3Ddzww3awAvwG1HY4WyR//+Zx/H3kXyUY+/OjLZr1KyuMaUpqcdrKs/'
    b'+d4owlPxCeaeaObArDUNoz/atc/X/FfkSzT1DkR8A6pJE1/dxtkKUeoRrqcGhv0cdAzTYEBmA+jzuM/R2Y6Mdtlz+OeOlj00'
    b'Iu7lLDgsCIUb78Sm4jUkdgm7Vji4Mutd8ecUU3xYj6r96+cnNeD+OTHJN/AtTi1+ta7QValhkR8S29/KGAo5zXYFElK4IuZK'
    b'HnuNyCEIx8ZnFgaj1q8bkjmwcC4tgbAoP6aHFCoQk0apJzFj8/gTlhMHHjBIARJDrXcKjxgye9HHD6Ms5n97hVlTw09/zHAY'
    b'or7Y5lsG8GmA7tvtcv75TlmxTyUmK4KeqtT2/rlbEhrJE2CVQwgrabsSQpxGXstl19RgFZQ2pG/X4hZINa3aOHKYhQJyZy4A'
    b'qjSC6MfLcpnb1qAX6twzkm0fZ+G0zdiy6tNjQBMdnXDPrrvP3muNuSnjVTGC5lgCKxa1x1UfMB56gtdHlpwY0YUw3uut8ARb'
    b'Z/UJA0hyZv0dLUnQQ0Vp6xP4sh2aW2UuKkCBYVLtKJFY7b0K/ViFSwUDUYUWZgkZ2WqaF8smWYOE/0+D+HPJep1ihu9W3vJm'
    b'M5AP2Q/aViaTc4g1gZ71vmrhVHEzgOmZFmbiA/vj0bl/omHtcW08BFhwlWMP62gvlmls0eoFq3TXcIMOzZf80v1gnLJR00WW'
    b'+JNBiocPaDw/DO7KFqDjsu6rHdb8zHepidGqsPDekJYQMme7DXhP2hIhJuxX21k8VGHz4UR691PSQvWV2pH6Kxp8RHWkkWtS'
    b'WjEBX5kk303gb4Tbl0P4UW6salWFfWKqjc9aqKrzEdQssa7d6gTRIU0Kg6kM/R+JSvR4OddfjwAUUi95tLbhJxNpAqlKxMur'
    b'qI4PCZ8o9KN0j3GmUh+BtP9sHT5LTVU33r/s6TgxTaA/04mp1YJXWZsRvFPOSOmG5yADTTnaIn5LLgmrRmr09zpTDYsMbEhJ'
    b'ILWEysFho2OD1CV/WtCjeTv0be0/vky1jJ5PEAi61yyOLBu7tBM7fZts6cRRPAOSADoXnc1tR2wLp0V1Tqz6fnw8KWaqvI3J'
    b'fZTrluzDg76lRV8Ec0meguxWib3xmrFRTgY9RKxcd3+8JjMgyy8TgLSuLrjeecCNlPZt+WDA11qM6Lzf2QCT3MO7StS/H5wk'
    b'EEqu6usR78mp/bDkhD6ZBzScZOfKdaGMTr+ZSu40LyN/D10uc+ilbexP+NhdogX0qqEMjfUWPE8z/T9XsGbtP+ZZZ8s+hu0v'
    b'NW0201APE9S24qcJudO8d9o/vcoaYToXW2S+a6UXLt9YOKAkAE6+pdKP/mgAWaQGN8yx//WrHpU0SEMnX2yKRq50ysmj9Zai'
    b'eM829QrmMVq0YdnNpLlAN+TzrLZ8kly7F0UctuSPpVN9aY8G68kRR/VBVXjzfEifv0R/PYURKo8VNl9+z26qVqyL+tb+dkh1'
    b'z3uIpaJotTQQa2HeVxWXbgeklMnoqjP23FC+XhVxWg9cg/k8s+hdnSWlG2Hhj/TGLk5K49AJ/9CPIUAxarKWxYKFfuuu4i9Z'
    b'FrTdPmnsbSPEU1u4A12dQ4Ah04aJclGD3VvV4DhgZ8jM43cb6iVeULbW89WfbJ/xEWcs7eMJvPYgtaNWqiG97o+Rb5MwAMou'
    b'xhpFpzlznhVOhoBxfVsidKC6hZyFWvjgambebUgq9pMiBv7PI/k0rpg0fB7HSDJmyY8BOPqCiWBYdSG/R/qDfDd9LkyVjv3r'
    b'XKZ67FvSayVqsAYYOT2JeJwOCb4/EPmaPe9hKdCW05i3dLJ1RGQnX7JI8mmqwbAiDQV4QEEll1CXyTj2ektL5aPfWpmzn6Fq'
    b'k20YunUyYiUui9AVkg0/RybDJCpVNquPIUSmOUjYe1agcAF5QI2+BN7lwgQslUhwJJ5fyLClMzXFT0pTjEUoYa8KwGv43SrB'
    b'qk8JrzxhUpvPXfhA9NzbT8kEPHF4BQmE/NO4zJtfEii/j5foY4xKjH+/lVsQ0ZekntaEvTRzmHLZZ88wkKGnumpMD7Z6qITI'
    b'svx8t4rBflFBDJu1DtRx0F2MAPnxNVoGM6vQOvxp4OzEVrJpLp8Ba0px0GRjvIhh2gdBMg4N8tskYVPvmJ0a5518XSkbbKJ5'
    b'wjKlqpUU9coDjWw2929eSQTAoiLIBZDNBlUq0q3wUVS/9g+MQ+JNHqsNMCRNkmuuLyAKBbPzpcGCshcvY3oZ4Ax5vviyDijI'
    b'BfJlTZHLF9mvE/w7A2LUgbzgwhENnkCnAT2fpj4p16+vLTtBO3gPrCk20Vd/zf+bp2lJsgvwd5D9A4vGUM0JIGtBt73Q1+sc'
    b'x+lkPVi5e7OYdIiFbkltSsDEK9QtwFQM3bHI5lxFue/luK4zXLf7NpL+aRKwoPxrCSFu9aeYvHwm0IwsERr6TwdSeIEmx6ka'
    b'z9QXpUA9dBCXlmEfhVNoGWLrSf/BY84hltsGHuucVo7LH9uqG67qk6sVLRv7LIclY+EF1I2rDBS6CADDKuG4T7kwIhsp/izx'
    b'AVUGa3kfdGiBXj/yT6tNDC2fOGngFJHs44ExuX6aZoho+AKKy79StafqvjhDG3IRIyGCmO6noeSegv/+ey77a7bb//Y/rTx3'
    b'Idx1VE75w7xtr4hFl0TjlI2KXtB1sWhwz00Salb9OOzl4msqkJa4PhLfwNFSIVbn1ZgP9HJw1ktucfqPC2X5hpXyRE7BU9vD'
    b'bQJcQyEIM8GRmWAEBaWaVq8TzGwdo3zkbwBWP0KOLBabJnJc1p7DqXSPPklRt0UatVATQvsuoMWXmj9KiuGDVXU1TK7ZWUQr'
    b'C6ROJiNgC+xhB3eFt2hvyKwWYJeFKWPb46kXC/7w8lsVK8qxbUNZD3B9289WYWsGMCcsxa0fx/3xM9QqKsa3/GtLA5haY32Z'
    b'WnGoWTvAoxaquHKm5EZx7erJFP6munFEJtu98pr/niDNQlX8b/YfRuu0T6Z3H77yVMQwVp9jU4VxXCT/KgJ4J0QvlHLNDKTz'
    b'27Dd9k0MFzZ4fNdT0GOrk33QHRfbxjtYyinJSpQhSabF8ijySpUCcqnTFa0BTWWG3vrfrJNwWhLgprJsTkEm/JMnOu6pi7bf'
    b'T2osd/mvHYKS6+vy04YaqeWGXxQwjWbrkj4e048DUy1c+uHHeQoK5hbOeBKFg3kguO2ZX7XTmx24rdV3PkfDY+sJM3pviDmO'
    b'BHGosmZ7abDmcUI7PLuuVihKRkuA0mPNJwWlUMdiBvJHxh0TNH7RMAiBleWL2FqY13yul+0t6PPwTakg9ewQCsWrNwdYqLcN'
    b'V8/gYSoUT23fRkZl/ALu65As21hrKIwOAmn82t6afeYZ1wpqYsNePSiP2qcQapNhod8eCETN3WT1YfgOShfiaeuKcItGZMLc'
    b'loSqgsf5j0Cpfi7y0vnxlGoRwW4lYpF1LoD80G1SHqTRVoz/5zREeCfxdKT4hAQGhourrD4KYu2QSoz0ZQ6M+el2Gcr5N9m/'
    b'WE93GA10z38zoiPRfmX5SjQFAo7VNoKM0SB8HA5F2h2WBaQx6yyFJXe2oq0liSQfRuAyqVmmbnlq1OiyjKr0la2U74ux+l0C'
    b'xVSlI/rDFdE5ykCvICNcm0P35zecDw1wIaZrztLZ8UAs8k7YgGlY2s6cPzLC09fnexoy5sqYfC3/u6BIiWJ7n04a4E/x4PEC'
    b'ragIffVNNmhkrjHOAflV2K3HMVDz+GSTZPzuYN7Lz9ipP8p0WVdJzPHrV9vLdsUKuuv9w7o8ww+Bgv5B4dDWoa6BrjtFhKS0'
    b'LDarlnhzsfSS2eGipu0PSM9e61y1LzzBtWsQrMasrBZ1XsBLJU37Knf7ajJezPlbjr/gHpL5xSUwm6VFMbLK5Cn4SbxYzlWv'
    b'pkReh4qzGJBxjWMzSOc1CnUk0ibp7PEHkUmekApr5yBZaqY3eeWq54esx8T5DdrxtGAWTtNcoiNkqbbh+WBVvr9oqCJKvnmw'
    b'ZlP3zQwlur33fwO3Fy1n8E/QKCGgU/DE+HjY0nDCuD7Kl3nb3OdtfcIQHxr/IiGtwLjDs9XCSQDWTmUDMI+NzwJPaSDP2O+X'
    b'NxtZFBSTQv+z0FN83vyWn6LCm7Fw5RK2z9fUSPdxMCoJCMXCMIvXStVjsOzndUAfstZ84occAlJYAK9sVrovXZ+Rz4aaNpI1'
    b'4U9IC7xAzXNazpBJZHqWWdA/xHRH3R9friQLxHZyAwQZgyl6+y4OEOJEcECHjg9nzBG4DBYTSj54m07Q7CySRrdabQnan/VV'
    b'YOfHc2omt1EaxifHJtLYwdbbAp3NRxXxjcdkrN2yyfVjUSAG2xvCUSifYMuve8t3GDQs/Q8EZYt4fyQ8Ka7k8iFgs9ME+ns3'
    b'yShTR1U0ZCH8++hG126c2pfQ9oynHP4dgS85b6+iTJ6/Ef9CJRvuRzznrmPVn4KGf+bbIK28gz6lsSAHM42TXJFmcXLqz+JU'
    b'YOTSQn5GAt7Ygad2v+VIsSAMo8vbzDhM2YYfcO7+NNiWVqPcbKa31V3reSqRNIIFihzkrSM9DegORfJ9UsGmqIpyRaqxpLWB'
    b'kHU1R8ooVkttSWIaJ4OPIgKTgztKjGd0VdRJ1JA36y90j1/oA9mzL/pRWZZUwnI3ueMFsludfxWfBjX8WzVtFxF1X/FBsD5B'
    b'j8LILE3JyEKu/ICqVdHgENAU4AkTkjpqzfcOUgPRbuRVeDm7Er0u2BrDxjM5ldDj+BmiHhwSrYHgx1KM8zf/vqAu5JHS1clA'
    b'5hU2Yg+vRx/MAKbDVASo49+hHMfcSjnjK935wBqaaRxQN+59kQE8Od5vqdJ0j9BW31mVr/EyG8Y3eKDerryI6uXvpxsQJHP9'
    b'QtSYmdjfNuKtwqsyu3i1BG5njo/og+6/NKLQtK6SxoTonknqJmhCElOH8G+S+VeLpPbmvMe4sRMENGGjRnKdty6zI1OO4YZi'
    b'FX3F6FJRdaA4eNewlRir4qJ69Se3zLRkGMb+6VzDWrEbt0gHmdYIE+Talso+r7S2xEYmVtharKb/FlfFtwSkP0sB59YiygPg'
    b'iqGmKH/F6z32rxGOmyoJhL3C19X+Seuz2bGq+BP6ZZ787/A857zxgUCYcvQj8nJWmJe93ypgkQlpi+4QK5w1xqt1Alpzyu+h'
    b'5Xaly6NjYglK3awbRXdDWL916+T0NswffKsGgS6v/dRkonCMbzFbSZYWCvjN7xVbQ4+H/p1ZyW/DZLN++EOIuFUkGmgfd+tU'
    b'VhbNWIvKj5E7ALwwyNVV5VrST59oSutosZahp0ABGHuPYVb8lJ0qeZguV7NgGIW4XSLuVT8PC50fBZcVvDt/jB1XCv8NF6E+'
    b'c8KwVMuQmJWFW0sMibF9k8qo/hHj3w5walSgjhl9Jz99QLRLIXX2Yq4XnpFjWjPLg4OJJZIlQWXslx+o/U0aHsiobvZvylMR'
    b'8ZCDy7Q7862XH5bgSZd5DmxQTNWjSH7fURUuXHr1WpeB15UbCsIWxSYn2qGXDNrQ1q7ibnTBlwIbGaNORwEOUb840XBOK3RX'
    b'0PzHEsHwx3SRmrsCrd2k7AxVsyj1dZHkAQmxLRUaVDe7tShqqxVKXMjkKPO1Nnedu4477FpK7mqVn/95E70AvFAjyLWt2Aex'
    b'dznyQDMd5n+iKrCXxK3FU9Gz+kL6RHwNurOP0nhlomGWwXiVL/5WkPIfZ9TLXwdT+0Jk2S7cY3JOd+efRBSAC0mm+20+Oadi'
    b'MFZOFWP+g+OMjAwGSo1ypWE8yfR7DtfLhHJstJ7Gibg/hG1O8TH/bfD4YpjZ6tP8u90IODMAAedSVSP+NVeSxpgyNnHGpppF'
    b'Fca9zxMwPBIYV+ZVKpcC6eQrBH5W3cLgE5O8gOhhiXKjjMxavUNAyoDmiydx/e3Ar/Lpj7eZlabDJC2XWKTCE8JY4dgngMp/'
    b'Zrfg8NO7TQtSZMJ04MilRSuAFySltqIOn4okWbT2bOhOCTAjlXFDtYfXjj5nFcsy0ZlPVZgb2ukLDf5HDTF+SoNB0orErLQ1'
    b'yAeIZsjIKTbQMUw2n5VJlXFPTAVRd4m99NssagXYeKYUGREborCMx2zYt3NuYV8/f1iIuArc20ViW76b1WcZ3QbDZNPUSzAt'
    b'dZrBtlGdbWKGBpF2s3/L7ToxLtBIC5DmZb6Mh9qQcb6yQzO2VP6jR8Yepkw1xlxl6HmPq0y1J3p0jopCYQ3TRq9w1a/TL8a5'
    b'zgViVkl6mv8AbYDPXUGtrVdDC1P0iSGMfwVP6mOybwV26wtuy7FRbnck+KwSAKWfztHR5XIKOzcLk785N27Ed+/OjLq5Na6g'
    b'cOJpiUi55kFqsHJg/DzQNj0/4Vjo9V2eJtCuUF2893129IyYSq2kqMk3b/dwcNY8V1lJYAGMQ60v34keXmsBu9HBLQve+a0e'
    b'0692AIjXNB2vawkRFwdF9Hr9/bBjewvQKcKqB/wxJKRWZTNRMwQNJCGXCv764cQqQqjMNetcddb7Cn1NZHJ9FVQrKwjP6NNm'
    b'QTYQdKnkcLF++qakaApSxHzlOyfQgMn3u4yRfc1HzuH8Ia4LGHFpectTHWuNuXMy3x+f0bijZ/mnIkid/W27DTF7kOfEvxuH'
    b'e9LvZk6uD76TUuKyqusdK7XwFp/+EC/1uilFWfEpuvvH7JX/lPh9vTbtkzkH2M24F4Ggv9f3RHCIkVQoWQpBtWnRW7+0s6hg'
    b'w+mogb1cFQcybVK6YEeIgYu0TvvBUKq+vvJSa8PL6xY4IhP+lKo2ZgSzsoxHLbFhjzUgHckfYxBXvft4Lo+oFjVaI9dfvXIG'
    b'4OdI2beucC5oc5sY8zBT053fEq8TuBmJYRy+47xjmbtlVDYdOJYzs6Gi4QBijZqDkAgRTGrKiWJ5edeRPxgGLS9jtshtU/9F'
    b'Y6p4/NtH/kdzXvnYpNZpzs0J1ts52UT/KNyVOqGRcqU2/SNwGF3UUIl77dPK9lhE0Uw+aND2fG7u9jzPm2dJPkBtbsC9rcHP'
    b'YBu0eFsYwVHJhRE+C5N3U0kwz+cp0h+HAIt3CKczIaoO9xeZng90TD0X6kcpAtNX9KCjrXAfENdwW+zsBT1HGudIQMiEONEh'
    b'gAfzCu+iy+KXVWYa2fpoQ0c8GcXRjKckPJMD57vzvJFutjPXP0Pp50Mk/KzD3UTJyjMGxJKyWp+RlvJGDqJOnV6J2ukcOHng'
    b'bmLHpX5qUnNkvs1Pb6AE/uZHcB8RFw6T9A2mUBjLEHBh1qI2jsJ1ViuiDALU1XjgcWRmV4Nu0rXE9TpV5ZxvsKUkg4XdFcwd'
    b'z/2RGfzsyaqPR7+45CeAPt2FI80DYohMjFtlYlMr7ALCkUfI++bPoF/jOFpF/TqpnllWl5rHHIyFjJaEf2MXyzGEhWtKeK11'
    b'kYj4Ps7ffwNjiOSy62QUnuDNu9jvT1vSqQJX/Y0DYgZx1zapZWlH31GD0Pkls1NCagQApK+6a7qb/a0EoQ5zm4RarXOSNos8'
    b'moemjVaPEulslVkvy1Y3B4D9+U09ZPi219dSe+T50IeAkxFpBJe1GrDBrnTtttobQXLK1LyotLNsq59E9eTGPEvwvEJTRroJ'
    b'f7+49/ocChASYuq6mTuq//AEz8cVmpmgMrviLibKF6+Qo4pOMbh8Ybux/tbuaCh56t3B9+AP0/y0NjaQBK5ygweXnRfhkQRR'
    b'67Osxx0Ak6I4AqIV0FfWFAV9KlBz1ZcPbyNfSDuaRBPtY9d3sQZuEyuD5erZN1slFA87deb5ADP36A9StoTUdCk/z1GtAkx/'
    b'C5NnzagWP0+d8LUTbNtsUbGntrf2TR8y7cR13eC/tseLjPD98RznKL5BsLpm2UaH8hclB/cZjXCpxIUpymhMoUt9+wROZ+xk'
    b'D7qfCSsZ5Ud5X/Q5voArD7Y06WjUN8/XQpfjb28FqrBI7d35B/RjYGca2xzELVWHPOfzQVUkMSJVcsaqc4sc+P+piCoa/dNH'
    b'KKQxjSyttoHXP6q4a21Q1BW7DrLovEYm9e3QMBdpd/EWIibGO46bYetBhCqUK8y6h8xApyqLzvCw6vQyhF+cYnPd2er0Hx6g'
    b'/lzOT2DQqz354HwdKMxZa/yiInH05dkdYngrLwHP1jyM2cWjuT6EwyoHxF/kpKd+NQ4rkDPYUt/5c2l3WZWgj4uYhd5mNu6c'
    b'xerVZ4oM3+ydzuAtU3ya7Tl3J5R1hRYpEbxCuMnfvFbYZbOjlCW5mOAjM7c8MmkSrXz4+h1uZtrPb6i9/iO9FXY7+Svz1BD8'
    b'3L0/HBuwy2w63hcYH+h84JZlmbrZuutWfGU4UAfiq7MPZOJh4+8bs/vnGihRcvtrboF3nxczOrbCx8v5gnT4XIOnwSRCqhf5'
    b'689MIQgsCfKRnKxqmVo+p4tb3uZCvIoaQdHhp4mrduaBMbvsFoI7df0Kc45S9tgAKsFsrJd9cDmNQJGF84zizIAbVPgaYAct'
    b'zAr34vzmJlxpg+r7NMO3j0TSPpkPhJCAVUd7BELtBXNxdI6kQyQfyVae28tb4sKqXCUhnT8V81iJxKXbU/mSJxKzYiJKnZBe'
    b'ENxpbYUWUF1Z2Sp24gJumIQTpQuzGces/NFkRPzUQTS8dMFUhMmgsdsuhGk0uq1mBkfaY3kQakr94jnKpH57t34tVibyE9xL'
    b'Ipvh6bZJG2ivwRjWdaIC9fJ8PVRjXxa6dUuPOL8TlksicxvKBH3iIkfceUJS4byjbmwoFfnIdsM8IUAB/Q6wndNutsHdgopp'
    b'/oS/nY6GeRVEcH6Xl+GmWyFpYiu4zukCLmcvX0vvR5aCF8bWVLZWIj4MwPAn3ud1+x4+1H02pjbPupy8yD35Am9/rgJ48G0y'
    b'UFfNrieN5iaqUYjB3zFTpeg9q1XCUwhh9CfPVQ8SB7OjULpeGemZV7STN8rU7njhnL4Mr0lwhNx9kENZYFZ1cMIPTC5lq2Wk'
    b'yYZI0UNUai/AAVj5DedL/0YgEfL1qRz3mt6VGTWbW8lesnYDrLxV3mRw5lpUZuyThKO7cvC3ER8KGPxck7Q55e14MZBxIWaG'
    b'YBwFNc/2bxK7660LSPXT0PHpRnAlOZCmrMdvqk90p0rpG5VHXb/20N02EvnQzmpiqdAqyXf7iABxBL87WdMzlf54IvzwmA72'
    b'0oOS6/ngF0qkH2OJiYQkhvIqTDojxX7OjpOAuAbJ+IDogW1zMgHdds2CrG2aB5DEYXCYfzCge3OtGUpofu9sHke/MArkJteq'
    b'yWu/Ac1xElebxinL4mjUamXeiEuNQd1mYOpcRnJJfSdPCoPoAoI/mp7vayE99kVvlmvJdaJw8FQsIRKfPKuv1iS0SNPjar8Z'
    b'ckkwRDoktkNTgXT43L5R3MvKxYln8xklKRctyjkmq11Bd5zYsnwJVD9AfP3S+oMtKbMvmxYLl1wUkusJK2z5zkV/eRa559WZ'
    b'uELY0WwrkiO+u+Zx1Z8LRFcGJPoKY15N9LmnQvjeNe7BcE1Ghj4i+G5N2G7/5+mBnBe0WC+nbv2XyJRQAqeS9lpDdLAbQtdq'
    b'n7qw5dzmNPUi+X6Cj+zjUdD25qocwOqIs8hAywZcSvdG0RwCx+Hxd0laXfpDjbmBjFWWWFahaaZsHrnt0i6enihH2HBR56ir'
    b'Ilgchr9/oLmuDJ27PyY7UBQyNtxEIHsGyvw2RzzUBQul8enRTuZkzKvFxIZCciWRvTAazNcN91CVtYaRNja5E2Vy+kMbAiv4'
    b'XHaxJEMtE353d5a+MU9LMO5B4pqkplIIdQJRnZfTakzRpQ/nbpKTznPkL9cwCWELBPPIdq24qpKf2YFu1yAaRa/axttHd3q3'
    b'/QPuWX6Chz3r0+bWdAAZwg8HdTE3k5FPH6c7XchSfCysi+2ogH6Yzj1RJt3Q/N5bcNZ2ctCEglAFCzKcYIYhAVix4DXJzAfR'
    b'iAi+bQCQHVrg6iDEDAmXix3L2Rkd0c4kn8vtC6xJgtF4N+BacYUukd5RjvLaX/yuta8l+axBVLM9g1qX9yz0o/zEWpDAC6Zr'
    b'MZAGuVqF9lin8ZDQggTlzdZFtoQjfpRtupORaKa9fvjSkGwPB7CwnolGeFNcOzDDEJsKQRYf8KNIwUM9xOpGurQGs5MQkjHC'
    b'oYTqwd7/lJ4q8Ld/fkUmzW35cQviye7WZJ7U8VaaL1idfyBlUtmBJ1muF9JobhJya9uf95ZcD6xUqWc9Z9cjfktBN6ltDVPD'
    b'VUvCgkrx3TsMEPfsVzAU2XvwsDy2XHkQ53tVwlf5z30ZUc0jmopHACXbH1v2d54jk+zB6Ab0Dxyl0YZFmd07+/dukXVzGK5V'
    b'FHMcCQ5DsjApXtTd/08/O1Mh2ucdUEooL9rZiMOhhHlEIJ47aYu/LfddSbJ6G/yh8uEQsTfn1L8BEDg2whyJ3G4YAGj8BtP0'
    b'jFELdUMPJcahnInrgMsqbJSiGDyiasX1x5A5zJvOBrj5RglKB8iA0Rzy2AOjf2Mubk5yvUE9lQiQ6PZ/hqSTNdTNHf9HVh9+'
    b'fp3AkXuH4+3HkLvDlILbwHwnAl4Aou9tpF1d3Wt4CiK1Hrc7ach7prtjlSO+03JlPksrOmX3IVIEwdgzr7UCZA74GxUG5Gy2'
    b'4yjMV6bQa3di0j7X4YCaNw6mJrqsu5IYK5lD4qRYosw3r2rQJgeTg5iylQH2ClfkWhM6LK85NKzz4nIXBzgfMTvUSOb30gCx'
    b'bmuxFtLOi2qSCILDQCp5eBQo8JB7IpJbhCYdQeQCfxvjH7cUjg0Qv/5jBta3JDOgZdsIWP6XYgdcLNRzzY/hTK/BJ1nvw5j9'
    b'xTQPzmrF13oqChAfY03o040F4JKC5s6Nr3yZhSNO9tAU94jt0jvIFe4ABjp9dg73s/wyKoB7eBGNxDTAzK9MIemqc9F8aRuL'
    b'Es3TmwW3FrgxZ43wcekmF1S8reicl5rWVtOonJZsZetjP+1GUdWRUumosNT9BMbR+wkfHhewQli8apGKDU0YRvEhcjPAmMPd'
    b'Qpx583FunFYz3yZ5KenAfk3TPfZ3/tDzCc7BhW797RHZFuajCIiEU5vKpFIOJOta5Sny49EkmYcOfZkEbMnZd4PQPCckstQe'
    b'f0eVdW/pRbFR9ybrd0CvTwdcPnaBXjKnYpBU9Mp3Zc/+LoVceMsLy1zQ2tzbFvsqtcJ9JDJfzbgVhKWp67FUTcP7Zy/4Mr82'
    b'5GOvuK+0Vw5JhV+WfcSvXBKPUWu0NSMb5RSyeXtCvWGtsUcxZWvtCVB/+LybWtyd+7wK7SrAp/j3MHs7IowUxtoYMett6uq3'
    b'o0rjwFcAXu3Q6HPPkQxJ6iFy+WFIXp/5b08WK8asxxomkvq3l+1FSE9yKILvjJvfhdTnzfjwdqvqQ21X4Ug0lg+2N4gG0cqU'
    b'yCSOhgGlGDTES3u7mJeGQogzGhuu7J0wvlD9jFEuqBp3Z9iUP0xtLQcRW5F1X151MgS79V5pghlxmBLSZF9y+qUtUGUHJY6G'
    b'/A7TMLmzePOSWn43/Kqwu9iNC053OEN9jDaS7O99NCe4iHd8JeNuzGvqBWlt4VrkMh/67Bh5n56udZXeUMJKDgm/t8qHIP35'
    b'5xE1xlqIvUuQ8M5SrmDD1+4RG5ajrMZyKcoyA5cmNimNYR8wburZFxG1Ve75hGNlNSa0RQJtb8+5Qpt4SI8b8qtO/akd0xA8'
    b'JArrsYIkRfQThNLpGl84wrihZIhR1LQAbb7jUeeZ4AkKRQRgDvNDEqoQeEJKIgU5CL/S33FjfvZPuAEEFByif9tXt4ZLgDxL'
    b'aera7JUz/G6uhrhGM9zB59xZLJGDMN/5szQDEPtpCWrKW7qH8SeyGy+YkgFOzqgX8MOAO+Kws4QZOK1WBHDfwQiptadm9o+J'
    b'17eSBW6TEs8gpbgw93Nt5jPpccg4OGznyMr8faq4xlf7n977c2Gz/MNI2IhZDSVmgWE0P5n2wKzlGl2azBE6ljAgl/pzN3rp'
    b'LAbkInFtRStTM/O5IL5/hzGUPs0AdMHOOjoo2gxgta+TP8i3kl/OL68LYr0I159/GWpe1Xr34DzLDJZ12t82N6Xy2m0UaW4Q'
    b'a8sNdVBKcQUYnj6YF4l33ujF7FDc2nS90yyZkXL7yNOTeSJgNazwN56JD4AWZr3MnhNZKlZQxTK0+tznjg/zNX5CuZ3uZ2Hz'
    b'aJKbxT++capFQ5hT4umgkYPx0t7NE/e2wh/7tvPOuPo698Y1tMtTr/MtpCp5RFghAv8wB+YFn4NsSZtll7ngNJrZ7Hk98vPn'
    b'qYZvMprH883AGE4nMYL1LJtsYh05QFUd7DL8m4S4Sh+d1J3RRcde4Q2e+vH+xi03unAuXo0/SvBWt+Ml0qeooPtlHGH9wbRe'
    b'qjqssDRz92LWBnXxGmp5LW6DRzqEIU9+Wv5Bcx5NJqfHr5Tu/Kndg7aU9oUr/b4OmyfNAWKBV4bjZI4RqhCWdzO50/x1dMYB'
    b'6rGP0p//MQoDAN9/4ihpPg31UdnxoNZpFoDT1VsMTwUvne1drCNLmtvL8ZPgh2ySPzyA8XLNJuPzWbdash+geRhr6PmJgWHX'
    b'Qm1qeTOuNwcYYb/plblP63vnBdykod/r8d6VY45Sc3X2SZBNe0HeLqT0df1yPraTh/a161oV3ISXEXyOh2Kr5O95O7YR9sTe'
    b'R/JmJPo724Urf6zFqAVS8vb56+lpfo8H9v1QAW2OqMGI30/bhZ2QySfSx2+QcS1qoI3Y6a1WS5ERwFiyd7v6ldq64HrrmBv4'
    b'MBeT3hSzvfGELLW8nnj/tbMJ/t9/6NSaNBzt7TqISYiKpPrQWgMUZmNth9UAkyMZ+zAAq/LTYWK1Or+9770hDGbW6Wkwj+L8'
    b'beNhxJ6b93PiG2JM/h0RZkcVpNFZwBaJDcNQ6NrD5nHLSIMxVvXBq0Df7RxTc14wi+2ns4A+R18n5JDiGQ87/DGJsXlEd/cz'
    b'MSOMsdGQaID4LBBMwcRZTkcRKgBZwWoriP5hYwS4Guoz2NqZynqLRozZKrGmqv2+f5SXWxxXLRJfFePM5TPdVfLZWfN/3JKp'
    b'YK0rMBEd+7Xz8XZGzkB8hRcDZ38X25ipx7BxgZTQUQZn8YVMBQbKTBzynR3K1XXrzeu1VxFxWhSiCLEf121oIaQFCkGeUluj'
    b'OWLxS5otde4zQTMr5Rxjy/f9lh9vHAD0jaDVcH1o1JSEKKmycuJY/iQfLNZTnkQ+P5DHKEAladKpbKhCMtpQfAN1vL8jgG9Y'
    b'OJ/YBquzn521pNYmdTlW9r1dzdlHahtNjPf5IJGV8x3WdDrBgW88LmZdyxWOjYd0Pr4OvZ3u5+YZbFdsjXHOnR9ZfQ4F9jNg'
    b'fiBhv0Wyo+vZ5V0K/vZOIy483quI1uV+RPjV8taq8a81JQGP2dy5sBCq00zm5JvLzWGB5WhmswNfyW96njA+P4HViKQdwvRF'
    b'xBWn6QkiS5s5CGDBy1+nv1xZ1Yt+n664xf5HRZW9BK7Y9+TH63AlMj5zR9k73D9NGbbSJPO176g8JTLdsfmdEraP9towlBMD'
    b'2mInv0y5Hllfbh5jYTLRVa67W74+4jMjLGw0OomLHnFlu/zCc2BJRiXKsccfxxHgxYUH56r+0/I2R9YyVPs2d52pbROGdWTG'
    b'YyErJxBq9vHi11f0T1fksyrhkpjRp3yQ28loGbUhWzi1rQ3U1OctCdzBqC49GuIRK36nXZzBHXMHwMqfexYQSlIiRlEbYQxs'
    b'rH1Bpd0MwVBosSMQPW8V7SaKzN8Ptu7gjYidku0OVqkbi7iB6QXiXvv+kyFG/vaBOgIs3gBbNsM8F1LPR3xHHdsHcV2YF6ih'
    b'mXYKQCil96W0CT+wSxOrtBih3P3bqpSknZ1gNNJzipqCmfqkBURcdmbGJ+YqnMHOO6T8gCmw9Die0LlpiwiLZhcQiClndq4t'
    b'bRPSAMr6qw0OA9GwcGEBMzgLxXjF2bGb6WZSWL6isfY+dMs9nTGJ2ZVf2Z90vCgQ/CXSL0KZf6/LZpOQ5EdqgC5vXDnQ8upa'
    b'E5hLJMdvGoBP0wZvwF0wxfX+CLRuLOkY/cl6kygXyVYSsIDeqVoIOFpXjRql+QjDKJf5lMibsgIjpRErjQqvUa6M+TdVbPOx'
    b'Vys/O58AwHx9w2bhTuo9jV4XZfU7Go05anYzaxYf1eArOKYmKYNxYtWvD7lCiiYcsRSMCyClLcrFc+dUZ0A0qPhgSTqGsY1V'
    b'SMhg2XujdCR1AGe0OvvDzACxz+OpjzAVh46z9H4INzvq+SaHb0qGMj5r6UWYl7pjoIQl9KGcft8XnDnQHoRg+fbpopUAtU2h'
    b'9xCoyhO0CQ/B7p5JpkBHpWy58T01XyF+9zEVXMrURsntnx6EW1HD5qRx233I5H/ciixk38Y/ErajjtjFCGZDyYK7hOJmOcr8'
    b'APR0FvDpuJaKWeGO6QxsTJY5AedxqKkAzUh5X1ID+qmxunbdEw5/f+H9Fz0dv3P/VspM/14sbGAI5htzq+c2nQaiDQ7dc+hE'
    b'lKBUUpgeBK8d33RaM1xDurnMv3k3qYFY09ellZLGT2o2QYNVksw9NKKiEn+dmzqpGLi4LFpNVLzcCSb/+AyAqCMeZvs7U2u1'
    b'X0kgP03M3x4yrrsUKpXl12Lin3+0RE9f6dWgPEn+JJ391iV2yNgBsrpvXl3GKadrDTTMrE3p5g1ok/EllL6QTYCNEPAonvPS'
    b'la2o7wYgn3OCzdmVrXJWLc6PsQVJGAD8LFJrbuBlWrhYJTcXGqclPb1CQ6T2HXXnYmwrcxcivGLcrGEzW66NsTtA4Qd2S9kV'
    b'TjqDpY4AclP9StC4BUzrLf8u63ivElUV1HOsOFeUEXxgZoLno+EnRYPViaa7pqOtKCRoSg14KsVfymu2T+bXl59B/i8WttNn'
    b'6xQfUjGcTV4z//lkvzKhFZHcYQsRqSY+UFeRr6zoBr4c8kKp5nW9qHi6IgO2tdPompB0Q+h+OEB8Lrt3O4FTj/J4d4Pu44Gz'
    b'CUSOZlhXXIOA4F4KshlC2Hwbld1rB3/rcPDD3lh7M2UT6YL8YZeWCAKcXWrmrpCvZBRde2ox7wlZsiR01Gp2Td3nGSaCPHIC'
    b'ZAhbz6tPFwcBpACcELQAVBSyoKSrNKM/3f33Dud2oWxakz2NYdwmsD57axJ+zsFSWzupSN7w3HHlrwgXly3/LuuU52e/2dpa'
    b'5Lx11Ii5dTfQwZWuPWW10f6UsrYwDukgkNsBPAivkOIyDnx1uZcvodRp3jqc13l7jzrJjuPCaBhj6ZBycq6C7zOyt3dOdPKo'
    b'ZSkyZEgwBW8M8AoIGQsw2iSq53Hx3zUFyvrI0cn4TTzpEpGaBuZHAtYxDhdfpEzXH+YZ+2CI1ppgetYqRAk6c0CFvLIuxicl'
    b'Gc2fynllShRQEn1owd4k91fTsLu6r4joUs8P3FSUEBEYGlg98pDn7i2OpY7EmoSAe/emg4w8/fg0SHL0WBWLHh18+V8jcGbc'
    b'37SA+FF1bsRfGmpshnFRQLx/iF+s6TsF4IjBwtfN65pKwEo2lYj0OvcyZ/AFInqw64LbrkoN0jfQkldvAvJ2nNwe91lIxyqe'
    b'NQS+gvguiBsb0iORwDhgFUxkNR6+EhgQXZeXZecv2s7h8wwIBx5cs+okBjeEVv9wwxYKdlqH4pIGT/wlGd5HYjzPI44GSfs2'
    b'gAijDK7ifYrnSaPLWcXMjopbHEQv8Qq6Pcy6QHc8QzthKyH8Knkz9RxVloic2im0TqL3zuiq9dOz7V9jzufaybNj2T7CSPM5'
    b'X4W9mdPr94Jxgvkc5kP8H/t3TKnY2Rqxtkx7L3pjZBRVlXXb3Kq26Ls5co2/KTbCJQchCcPX3nKJJn8A62C/y6qm1vdoOyP8'
    b'lyVhi0V4FI3/hNTqx9lvgLoPxWCN/zOxVdqGVIcjkuWcX7jDbgRr6KzTh3gA7oIMFH6n26Wf/1BfcwDs47c4OAMSzHIC34ZQ'
    b'LSfvPfEJy61xjLTsynze+5n3kFfNc++1zDKbJhErDJYdhYKW90wY6DUeiWBVvzpLrrdVYLY7cgfnhHY6ocL3BOyWxFhxvQCt'
    b'hj1Yt4EVP32NjITVBt4z6CXMwh0uSpAFgv+dbI5+yfUoubz/HtekPipc71P4k1Aj9pgCjz/NhrncZ0kLsc+sJDjFdwY9Ph9o'
    b'gbpOD5K/2jHoGckjWgW55QQr/bLx6xcHmnlEXzPicI1e2jgp1AfDejssagDs/G1gVLwuBXzYJMy4fDvoIaKkn+Wt9hWmE+ag'
    b'H7IScZtw8A9429WcwlCg0Wap/GUifepTt3brEUyh75x+v0lVaUXX+ijAaXGQUerHyx7gXQkDjVo89dN6jygCWu/9B0OPM278'
    b'KZiI1IJITBSWzRrsnmpQpQiq95wHeNDIDW1n9eyOwNCnZlqYzP8uNJjfC4h3hD/DQfhApz75xbpeHvr6CDntXJAVhavT2Oqd'
    b'AVSH8y0ZC1oA8r9JO8c4EdwkHED6LhTLadDtaSCW1aSCYZgvjq9JceKyQW1KTRggfPsJXOpnYzck1K0y2+bbDHYqpbuWzz7Y'
    b'4DeXxCZODkKh4RUWaxgWdhKV0cgNCd9YGTqJ7+eeRN2zXCslI17J4fYTGxaN8BVm/0K6LV1Ewac2pHV6JnqtQbwVV3igg2zh'
    b'rxer5geUCYTqJOb8gP9Y2EwdOZy67SYJhfptEi7a7CK31oIxXX3uVMTfXrcUBD+7I+BaGJ5BNEPDFkUlW8hS4XhCxWL/3Yxu'
    b'Ad3wl16Nj84XO/5WO8eJwGGbm6dQQiMcZykMMp2W1tCKuwkwOSmIXnKX/kkijX6ukKNldvb2YoOjLwrV1d/AIS6fTRVYww4v'
    b'OeOrbvuYl9/8Vmh83ML1ethx6hn5WKvXkSr0lcFsF46KMb9OENGZj8nUKqLAi1Z5FeCcdrNa8y61F1nw7Q9s02MfLyDW78uO'
    b'aio31YfIThuK88nQ9S/8uqieGE3iGlwlLIw/tRkg56LD7pxNHvKccF4iRdfZHIVyqjmAeKhYICh6wQ1lOiZmRySLZmvUDgo1'
    b'QTOz83SDUVOJQ+3GtS9S7fNP1sBqJi+yO4otj4szKeqTfePbZgPF9FK3T1u+B3YdKmAExWsBjQ6lhu+huop/mPoVWuA4v05O'
    b'us590cVaaKmR1YB5jleole8uMEreYikoyIPCh0QTXebPHx1USFcoG1n5/Za44aqE4dNhDtHP7Rw1KE3/vF4llKzAF6+sqqJD'
    b'3b4v8o6WcEzJRt0Gz5W7k3OteZqfe7d0TtQHz5GbPKlOvFdZsPxoRFdocVzfexwdgTWGfMycGccVwfOwqJmhxwR4mJIbqttL'
    b'3voqu1hio8hnZTn0NkxEHx5qdz9PSzYsR42oHLydksLIz0I+6EHxGengxGIDxk+LaCVKLQDna24VN3DV24qVys6gleg2HuK2'
    b'3kQRV/h9m+w/rqevIDvRM6j/W/1hgNLy9qEnxgYxJQXj3ix0X7l2habx+yQAp+jlFNkhFB1BmbyGggpDphf2vN2v0rIuvKe0'
    b'NWMCdjGmSH50zBmwIyiNvM6aM7pPDwoZ0/xy5TNevNpSGIJJ+LE2NGFZ+oAagmYmlH5QkYOgoN2fzDQCtnMB9qZDKYK6Zrvm'
    b'jOX4SO6Q0+gjKBLFZcKph80s1+9gkJGDrsz47pYrDP2JqHbsWqNkxwHwFX4zKF9wHV56UdqixRgovqDjTOCou2AqnVpFPlxD'
    b'gyzcbBx3QypF2UgEYGXXR6wbvB8mIjT9jAA+PxZFev/6Bu6vILRErHBhuazFLjOLlKv78bUkznH4cmh81y4eyB571fSkDHHQ'
    b'/oOx5lO+Qv9ntkNyd6ux4/46SXfLflcPIUCjIXCl7bPLy6KJUXfFc/nUWArGaV4TYXiPPhY4zhJIv2gp6KvNnpeyAZzRw12w'
    b'/IFeWs8RLCz9RdfOXtJcKXBTzoQ5/2TK1VcLH9wLPfNoHQz2f4KEkiMAw7d2ETLzGm34N7fRoSvSosK1onRWgeXqV/CjWK9Z'
    b'i7QkuQ1D9Vf+McBPi3+ndARztnYUL3+fmzSogfEjeR4g8pfTYlPIi6GZnAX1wZ3ff6iII9xppwTmlyXhde3WE1ZwPO8IYGMi'
    b'X/+60tKUgUEplmhjG4vZj5h2mgYXgFUs91rSZ1PPp+O43S5ZNiC6uidio+DvI/BIEthov/Dh/Go3bCecZdzBXMRWlAQIfe0V'
    b'J9ZcNo2btq4WVv7bcBnuoIKgtb8MwOLP+iFqxzFdZTFSVu/tdzqveVFpAcKJuadUNKfbBEq48fD0DVtPbMB8scRjRvQXbFbA'
    b'GvIk6nSYL4T4jL6ewru/1OJHRx4bNZayIeTQwtXSTsiIHLCuZn9Ir/U4FuWVr5sU95t4dBv/368Vv+Nn/PNxI61LPhST4yAn'
    b'qRifyNWAXAzAkK5JK5QiozjE/rfstaFxFnJwVYQlZDdkVzY+DpDxcmGhGMFJSNMr4SR0JtONtuXpU1Oc6Oufw8f4vnaXc7wF'
    b'Kp8x+r2nqarwxq6KRBTp5plWDyN67M3Kkdc9rw3ptGr3LUrDb+YMn7yF2TLOjqrZWbsV64ZMCGXc89wlj34f99AY1wnxzUeD'
    b'bunTVx2NacjKhSic+op3UG2S0jXjmC2SunF2Hq5mccbgs8c4bULM64lwGMPt9kVWaAm0z2bcxbzAcqQAj7mBJCZv+qrN+6cG'
    b'Iso3mHmCchEDv/C8l2sUh9H8i3IioC3XrOkchupSLwYcoZIX1BzwvoWF1u5oGQoZEwIhjLkvLZElEmkg8WAzQTmjd9dHXnsn'
    b'0rjihUnWMgm5IKWfMeV/J5jCcGxrwhZ+05Sh9qpT1CZlOnZXWFqJqKBNOqT2jk5E7NydJf2fMFb5ZQiU17Wo2kWUZqp9q3Af'
    b'HWBBrQgEjKroOSNXhoAE05iBNJu19Tn6z6WX21/Ooo7VoC6Z7UVxOD/P7cclqJ60uaIFkwlEI+jG+PH9gZktHgxfMCnuPEBt'
    b'iJcv7cMu8N5x1RO3XEfNWhCXqTFb3IzmI4VbxvZOivAoAid74ZE7mp7DQX/CL3eXekPU99GA5600dRJuRPCkLr07BM6ZrJrP'
    b'NLU/DAKzATe1ku/sBdPcLiM7oHvKn0T4NxKYDo0yjmF8+HgbTxmlAGkc0d1ieAcQA+9ZvzIoKii7dC0FxQ4F1z0U+OUGytNh'
    b'rgub1CT4KL87oehAI0sjqE1Jo4WZIcjqIKE6+SBUAvLlgotW5HSWFkh+wtC8HC5GB5rtcCm7PlPe9FLuDIjuB81L4SGafKlz'
    b'6tCVQ8YrX4pBtDiHVvPjnas5OFiJReDEFmTQUuZyNtr8LKTQizfhYPGdGPxK1PfE/W1w/xS1jMPrp9VcoBKqV0vmfbMuaaxO'
    b'Vksti+HAouNmZFuDT/DTPM+BqvbbfQbzC4FZeAMdsA7Hhf/7rcTCNPHw2n3JtwpPg7ElgCc4pbrNhKU0Ip4tN4fJutI3D4Fk'
    b'ZW0aJuZdTsqAP8ZgjFzCf/jRhaMEsguBPy8qB7UIGiaWjODPYOjB3oQEVLcLNOlCjXwFHwDnHq8VEMc9jwZA9dkeK6h9gbQP'
    b'B82uHcJKBKqmoysOl30Iv/DrdN9swnb2GjMPF6HF/OdlJy2Rxenuv4M7p06mf/wHYUVJ/c17d13n1yPAyumITw9cITkJaWHH'
    b'ovRBBhuv21ohdLU25hbEoWXVrlUeqMuepLYKetvdRzGAsJ6m+q/RI1H4wJzOSrZAcjhbnivJG3wCWZnHBxqkdl0aInGsf5cu'
    b'7I3ff5BoAPhi3+D/3F4H1UZNzx0AAtkx8SU18TAgjecsq8068eVJMAt63stgB5JoD0futb+9i7ZTl7OKNGNCsPoE32olSil1'
    b'wgPjHYUj7FM+sw8jfldw4zpDPJNfjylDJkcracmfP4xRA/HIb/px79LVv8KsiUi0hlkLuK7l4f4dIrfuP5Fygp6Pi+XhkEf+'
    b'h4DcGKn1Aft1uSbUxSVDXw9cgbmtSuST1+DDznvm907LuWTbY9qhmMTTVGN4egk5OWwkV7w3BH0kjcxAOx0fi5Httdm7xkTP'
    b'PTH/HMBgAh3mNMDdKWDM8SaZDA7mGgINvaM4WhF7tGBzctWSqoilUxn7ffTaMUhv0reIaqBnNaSpI3vRPBMIzCB7dvu16jp4'
    b'0CVvf/pr7b091i0AqTihRWV8SAWNmYM+YVTqqxel6J+PCuzgZm+H5QsH+oVwecjnFrEcptNU/WBkNcjE/bZYLxEaMn1QK4xJ'
    b'xesJGd7FDCWqDuBj4siicTz1H2tPhno9IZDXcMcmiV+smFJG/PtEbJgXu2rMkCJRbvtZ3N5o/1jXJsD/D/2bTnah5x0/Mlcd'
    b'Hlh4C9ptS1fma7WOep/sPYI+3HeLIaNrFIytUfUao3nT0EbtW+aYZRdiycZHxS3wBBXAK8iGhjBO4H2wl7GKi7SV2c2jx9qQ'
    b'5skN4A0GtyEgSoKhMCtsUMIgPV6hVUy7G+v7SX3uxSYckkF/o6hZaGUviaBs1WuVlINw08R4sVuFHVbSRTzJff3jztF8O7X3'
    b'1+vgISsI6eJVjcbGgtJLLeKUEgBh9Qp5/1xeZ4cuONohhkxffuzv5CXKa87az84x4tyubu+BBpRkz9Dq1NNVVPfrXmyGQTyc'
    b'7Iqd+ysBBMSt7vIOjm5RX3aAJGlLnCGwT7HFl7r0huD6tuye5br9lDd/FjGPlYf+jLVUdBd2j2P9Uc683vLEw+56vFx1pwr0'
    b'jsdBN92xizVoa8yq12U1ZhZ/ACK0C2wuorQOMjxjlCaD1xSjlDSR5lYEZQdOU6CQa05Dt+46WcyEI8Prn5rmzzp0ZJxdP4RW'
    b'MSWXDPVFIBS8JJx7wKlfWVkqbLrX0HTbeXPKfs3MxQkBL5+GBH8v2+hzcxrX+AZFS53taUnExHBaryEUgfAMpk9cuSWa4i9V'
    b'aAI8t14Bn8qNBo218h+1X6awUtDD/6qeQ1DT8BhQ2xdAYXaaKb4bcSLfixLU1WcqEaqsZLTyqIgHRiJy/D87QfrtNGKq4f3F'
    b'eXodheKQN+i9wMcklVB2RlOhgZ1djcU806tTiu83rMfjVQlsYRguVj9JV3eyfx6L/XcbQDUm0pNUY5pXA/mgzylEsaVHYBP9'
    b'HzSvglckgJKNfVb/xJMFFjTubJX+IZzblITbLpLcNgSQT+YWKa2Tg7f8PPLO/HsQXds3bfJ82BV1DXeX+uTljXVNCZmMqpMH'
    b'Bq6mznOqIJqZzukYrdBb0xnUHeZQllPMX4179YDXylwLBdTiskZI2yvSwUVaY7WKlXr1Vas2KWHPte+IvnyUVAWgosHsEt0Z'
    b'PII6JcvK5SVZBAB5F4JkxBHDAPC64/Pw9ORLezG0XZUYcAZR8UcTYi3Muyh9YNdKkDRS+72vfFxJjTj6D/8f98S9L2Gk4CSF'
    b'iZF/CMn9TNpdQfcC/skyN+6+eiJykLOWKtwF+OPXC0RERo2k7QMmK8djEkxh0unGAQgl+VnPL2JQqH932KeKspahSyGsSplG'
    b'cAigcsjiKxLXyGlGDI07ujvvEEJGPTqAKpxE53Z9kTJCn3nHPEob9Ab10AM14EKS1K3g4UOK2Ovd+lIDpktcppEjdCB49IqY'
    b'HOejOquYYzN5nKVTfeYVb56HFzacBo65lwH4/HdUTemTO1e5rN2B3+g0khjg6xDsVQKz5eVUHo9d+SRoGKSukj37H6rdp/oh'
    b'8H54mWvB6ZCP7E8zh9Cw8mLYf6g9qPqTUUoKCcGS0f2Su5upaKo2bLdzlSTDiguVdZdwMMOHteVJmXpatLDcYJfJc2E42rNG'
    b'b7GYaHhOT64MqLTxZpwy5cBEVUSC/NMYzhdX50W5CM9cWuehE7V/hI48TBFYSSK8sVTwIuBKc3hpQz13W0Ng/gtNvLjngUXQ'
    b'T+wJTQVlsNwNc2z/j4VfWaUdMl8S5UbERlR6NfbFHvfAAtJO4epYDBdNGPurDRcwbkbD7dF3FcVzlmL1rFAeaKWLhxMIHBUh'
    b'Bk80eu709wzGrvXkdYxlvorLXxNQ57WAJMLnJpQEKnjO3Y+nm8Jj3NNI4tH7PWPP4EVRhNNC3x5ceF0lfE9qeay4BRJ0FROb'
    b'sMpsWazOhDYbefgtoC6ukifAceAVczO4m0AX4Tw1CKmA15vtXbfg1ks7gpKqwErIZrKAI2QSCNjx/bCFWvrF2NMaVmJ1VJiH'
    b'Rm/GCXFgJ/bcUg5WVw9iM7DKLUgxwKlSmZZaM/QAzu+wCGSeIqqohEpMghb9/bczFQ/k2p+NK8AQW5T98ifvGsMVGxlt0P8i'
    b'zzifhoHhUx18mZWvnZerbbNfXd1SVSShbeEBCQPiYg1neL4gzpe3szqy16lICezsiUVuTqDNurqcw6w/Hj6CKPFBXRKuLnrx'
    b'KUQLiw5bv17qhK1acF/hAoDXAfFy64K9V/D82xu1ZkByEc3OgbtUFxehoyZPbCoeLqLh6fSoBKbntnKJoiepx6CF5KkUKd6X'
    b'um8LDhReWecQWkNxJ4jBxBy3UUfhCnXgQq7ISnh1VdV1DcUnHVA31cZN5HObNwzFWMRplKwHYRvUCwW4BCeDuFfG//utT/Yd'
    b'dVlmYfx4p/nAc8UZvGNi62yQzUF4ch/Bes116Eih+twmZpi2wMHbf6LH2HR7oFSwuz9VS8mJoxp4BCoOXCJvyipWb8IYYDPy'
    b'ywE1vwNM+jdNwvZUStS/KWJRERfhgO1UNTpXYdzIoLfm8c3lRIW98gwrYnExChhkaaRcoYsjEpRe9ztU6pBPF5zHKZxGNos5'
    b'i9xi0arCJP7wF6CPXpg1KS43yo7Vko5rhuQPYIMoLY9bndDfZ5tuQ4OqTNb6k6GGf9hub7Q8KJfZ2xjA7iz6jE/QyYqSedKI'
    b'WSl8Ts4NkyWCJNptDe4Ny8F4HayRz39nCK73m5UhgkZ5Fx7BVdpaUEPeXdxCsDFUyzcNCsUrIA4geYNoUQCwt+NQqLzjRmU2'
    b'MDW4ch3kI8faAIkeTnflZ/qfVOCHj71rk0JkNiCvWNJpz9LmQIoePpMFE1FrrQjs4A36oGmA2Xx3n7CVEqDGcDtZ9KkP2b8N'
    b'rNKJPMlpvHHJfoZW/5xUfQBXvHmnjttpWdmgh8AibactjOid1sUQtuAzTBQL1uATQrzqNTTi8rCkTRWNVXe3BBivLN+4ON2+'
    b'Bfzbb9bHk3cC2taoBK0koESVESGGcDO0qfhj32lD9vfSUVh+cIK2/s8N4J4h0uhjmJU0mNIcZCISKDBaIYX8eHM3q+umu9OR'
    b'QEnuXEFzB2EkJ4JHwUGzRUroEVyuAb7+R/oh34HBF8GtbP27xoHt61akUtm5JFG/3oeWsD7QSb9OKTn1VaRO3+iZuJZvMC0n'
    b'9P+hgMBYgnf9ugFXa98tjKkzyr0S9grX37u24E/zlZjiclbM/vKJ96Epeaw4s500VoNvbONdnSvl1EQTz/s3qA10jRDu8Hzt'
    b'a3yHqW/3Oz6y3K915ZnlT4geKVXlGSfH6hQFzwwt1q6EcCM346LzATlka8hRq6cCSTUmFBCjV1ThVM+THiuDEIKy70yY2PRr'
    b'nukuzTYUPDgiw0BTasdEL1ALHL1YINo/lYvRJBC3T1xzETY3fNNGJqKdravoTxMpwOO0YRJfaHHPRwXK6dulVPF0z5shunM4'
    b'oEhtgCzTiWrnwLonB5ondhHkc+j7kWna4/ehItNEApEOo4Qp6H2S+1NFwv4JnRWsY4Hk0B82sjRvTpiDfgvEBJ4QLcnDYQx/'
    b'orUbdK8JAepveCViYfssFp5ZzV8zCTqVV3k9XLwPVON/oOVM3yl0XDL4YZ6nuGrhZuSbA5nKRUIF660JfxMpPcFt9bnrujzx'
    b'OJlizV1SUVMif1fXPbUG0IZsG1ccRp+8tba1HD0iJAu2F0Ut8kPhmglXK61MqdwCb/MoQ5AKpTkWcQETIURsE5/4psYRhd0e'
    b'ivZaABGO+QYu9DU3dhWwnSHUUNj27frlsY47PJI1vP9E8fCCpuxwlWjhewI1xjAoEqQC9dUfotjebwxAyvUOY4PGZ/MvslEB'
    b'wXJwVKunRCm4vb6kbBQ190tQ6MQEH0Rv+mVDdZRQMnSpyjgU+4x7PNQTG+BXDENq6kjlls/zU7GR07qWMK7HYC74CDqP2i20'
    b'KHDt2gVK5Bt7PDw3zXjDA9tx65td5kzaI9XVXr4RgSFP38tbwRSSDpUlPKw+Yd125X0/zALIzjVYyLN587MU4/3FYzp59Z+0'
    b'vIJZ1yIqSegyZNKefAaPLCvJtStzikUfQ7LggSdi80xN6GN6sd+k4gsNxHs+IvIiTPjZp17ZjOUgNYPGyn3VR84M2TLvBOIN'
    b'rmE8tuFVlZNBIIYeStxYctFbF+/UooOXQeeAhgzRTiLhOV6RaK/YSdTx2ZRFOT5IN6FE+ARmjPkdxhucT/GedilggXaqP9JT'
    b'UWuV5vlQ8d199AP7vYKFVJuhnkw/N87Fj2/dSHnInWKHAbOx/1EycVCizpzxGrKIIUyNZpMWOB9/mwxUi8AeQoRJVPaAXGBW'
    b'uqqkXJufcppg4W4k+NOkIWgUUWEeqROgkFXNRShZ7HOMOxnqMfnIEn0JTrU5taLP1/BRsR6XtwHMxnasSzFD8KBW2fEJ/nbg'
    b'QCwEPrmL7R5wJgPDaS+1pf5Gwp15efkpmVeis3NX4pY4om5bZzEk+U47GRxPFJ2qCJyVnLmuNuEjSS+8PLlsZuf8FDR7TJTd'
    b'yR5yc2OrCDbrh85oYcbtXn1c6bBwBoE0uyG3JpXtRvLR48Rvp9BZqvp4Jg+YPRV3lLSXqB/Qakt5xZjsntfu/Fa2QTwHH3fk'
    b'lb5Av2ht8eiDaUU/MVPBWSnBPa8wowMfSeV8Bd6wGuag5ZhMvDYw83qqjgkL04DKUHOh0ARKClYzvUG3JhL7I07ks2cANmJ0'
    b'l6INsFt+rSougFRkDtT5AWms5sxusb8yuw1iKEvB38gVknCGb+4TmhqDsMxClng4zq57jaF1XLYMFDIZCAZbevDOlJ04AYiw'
    b'J8hcwH+35LI39nwYuTqTvNo+WNfy2Cw+cvMiMlyxLFwoslk7dHXhIILUCOguEhxOEsn+plbM/RTWum6CCJQJMO2wrlUHk/My'
    b'tg1sTL/bULSQMt/24LGRp0eGDQsb3t+VXU9c+TeCKMxrftxL0cEmvISht61Km41kqz5NIbq/b3DezdA9CM7OdvTauGMoT1TX'
    b'zFl/F3CJCAAHVZNyk+2EOhVE/uaGpa5LO6HA5KvE97MsSkJ3+0+RHidnfXFli+6G/5U96OvXqU5Asy5m0FiP0q6RZ5kTuw+k'
    b'rT+o4DjP5MUCb4kXUhGDCsChosyU+GvG3ExS3DB/4s/7Usgh5uCP+xSRI/hh0tXgEcYcY22aCIIMjFnkNJYwqo7Y3nvs5M51'
    b'DtUuAfV+a/c5dk164kbawGZAme7t+WIymJKNlOg78lxCo/cTwMzq+AA4dZ6GwAIlbfyDjguAVYVAx3GUyzuPEuWxIUcIIW2U'
    b'V1uariHqYmqji9nd23xb2GLXQvzZKnkDmCwIpp3NBLg/1wXIlOlMpzCEdaemoUCrCG0lwxjItnSc80d9QhKL4W9ZbQoUD1dU'
    b'5CMd/66U9Ar5dahuq9ejfou76B5VGYqgAcRO+rNy8WGsaAuA5PEReQVpXaEF8Kf+ck494Wp6MHRbDLWD8kPmKYqmA3occLRV'
    b'2eRfTYjla/oBLzMwAyuTcnhfn6RKvjC0hv55RouWSZQiLUi3TAyj+s3Tjjg+0z41kSWCfnIdqouSeeNbrWAdCwLEC5Y8crzF'
    b'4Nc6VHxq1n8fcpGW7tQLUT1T6o7wCXGzyG5PRlLG/dpgcdyuSq8tfpTwBMbBlIwkFwb6aNfFYbwPcBG2TknzUOrzspAXAXXL'
    b'n3SEKfSrjBTCLho/jVxETgrgiqMpq3b+1Jv/2jLfCP4mhkMr4KbLsrEzO93RsWwUn738yEpF2ykXjr2jqP4GthsTHqnfbC+s'
    b'nx9Ujr7Aexva7pIR8mPI9DswRxvty97jqoba0nWfdfYsqw4CY3YDRkpp8sSw/eM5Rv7scdndy29uD/qMdhJQQ9D7vHvkkyQa'
    b'5BfBydBZ8JjrZjotsYeX+9T/zjzZp5f4njlywsRZfzFcuojPdcSeGkKRmdB8iF3kRToV+QxJwScPJkuFd8nNzsU0tLo5ctfZ'
    b'C5iXgvLD84A97f4anSTEQawolwViy6lxRCVA48sIJT7sDjktNYrJAh3e9qjzVctyF62k2L45fsj8bT+OxZuoQD1RGKv9UbJg'
    b'K+XSsbXDSOTHrHoVQD+xMOoJSB2cPnldEwpAGDbJ+mEy175U+GS+mFz0L3cGhdv3vYn/fsKH9sECynwjvu2RRC/ieH1Kb9tq'
    b'VTFHnXo4jJ6rHGK616d43ZNMFmA3gcVhCnoppRhgV3FtB/OjaAq7+eK2NNofI+LbynBV+D/CoNgo95Z9JjTYYhviXr+NVBQB'
    b'CD0ZnnPxDqLiFV5OgBQ6Mk60Z/lqf4t/4xmNvg4aE1S1pamx33Cm0+WTFwidOgl349mc7yzXverembmsRr5tSi6EAIC8hmHL'
    b'FYpzLmTsXc3Nztfw+zPW7aeUquYES8QARjHkI3Ky+ngTKc1dQkBc7EsOrGx9oUu1zfqfRYt0L2+P/O1H1ysnDGItg3d/IZQx'
    b'SB04/vEih0XhZQhw8tDeTUqgVuPpxnbDlgwSOKG/t56oUst733zSEtLqYA+X/zQdtEm8jnjrjmWSmWlSZ17Lwcu86XJAvddz'
    b'o+n3M2Ra9qAWTV8BphmXLjqkdKWUPQBO8HL1PKBocHbMpJTYbeXlSNN1x4sXX/trc0hR1gvgd02UsRgZvqUnYxzMkORweuNq'
    b'11NHhWjLBEWrbuOlEkekwB/5sGZib8UFh7/VZfdXMha2JMJBgW2awE0ZofkK43rsJPpfahZuwg8BYAdyHqUTFKNzjjQcxxwR'
    b'nz16jI7/gRZX81fz37cJoyL58EZALGrZ+Jhe7qXqJvw7jd/Cljg3mVzKDAz49QVhrdJVWOuQ/oO/YQWgfSeUbO7JIbitZmMa'
    b'6K64AmbU+Pi5+85mUrv/UxAFmRwIQJzGgOt52SNWP/gyjB+1WfHu9PoSqxRkVthornt7CdQpI1XR67xGa8dY8Fm4xeNCG1u7'
    b'YFSuF2ci1IiLmJ/EQFECYGetTT0HN9Hr22uR5+WXhofxynTXRugu248sfKMfPZhko8+QPq+MAx3G0VFi8P6YjOXArBOdgdC7'
    b'ZlxM/7Gsszu93/G/olqdxkhHqz/4VUWT6zuDPmyhyHgGSelBrzOyOwFUK0/7X0eiWBiNcWD4oq2n7vIorfL/B3YRpf+L8UP7'
    b'1SnQ2FhlMZXPjkUaQNDhmhstZGIaleom27cRB+oQoVHzvQUYzGRzczbO4hjYjOKxHjg1VOCW4o0tC34NaM8Oj9Pp4BnqgkyO'
    b'GG2cSWhSFBLBEt+VOYZRW7NRzK0aUmclc6JpnfLbUVCom5gEmEuVkcUmjOPCwo+bzGbIlAoRl7cHwU+yGzVuuZMOYOoyqKn8'
    b'HCRaZbpHHEOwiiCrYV7U1zx8+kNgvrARqSap/WwdalIWKG9+wK13Sghke2s5m4Fm4enRSqGtIN8ow7k6DFwib5xlG26Pi5zj'
    b'C/JD+fS9uwii8mW8NNiHK+HCNrsuTfbaA1941ueoxCzjZ7Iexs6SEJpjxTUge958NtHfG1BB+Lc5m1RYqdlHRetCIG24MuRu'
    b'95XloK2Oer0ua3lhDhUIcvqqROj+qyv0z0s+Zx98CguOKLBw1HF/I8R9EzvkZAb2okDNezQoMRzT7FY8OlbRSnfYbx+hxsl2'
    b'Eqo0fedEJTD2NhigYhnnDcXmQbzV3BquFYQEnpwBBL9a9bFG7oGqzSkU5KTS2IzYxgqng9fae5HFmThbaMa6k3a257ThiOmq'
    b'OMOqxzXrDD1HVPOPvqMFR9YWTM9DcK27yPUXvikSHGod+L283YxgoR1+bVUDO9SBnymnP+ktKp98VBNaz0xWMXzazK8QMMhH'
    b'4ClFR9132rvFvpmE+HgQrxH73k0HNVxTiOvRbgJlTuJeSfjod1l+qPfNswZm1a4Eej/J8c6D7fnxW9h2PEf6ZtN6UgZl388X'
    b'c5w3Ddji0W5EEz9tPFvKHmqTXxiNU986PaNyZxhypEj/RF/2MuX8kL8vrbPwk7PDOO/7lRPR1uijtvMNDRf9nxaKKFI8jmCR'
    b'vPJbdMLAp3uJ3wDVMWVJT8HrB23LkV7XOq4tydMHKwstn2r+qJCdSORiMNe05CtfklrKoEfgoJvUgMP7qpy8w0wBb1d0tTzf'
    b'SJlYcciOtXtbT2SHhZoElzLLEz0eMz5CFIkVgLZAPD5yzYMHvkq6Vi58g4IemxjJ0J5fyFX5Ers+7hKgjjrR6bmGr4EAmvBS'
    b'NV817vEjjASeFh5VjeKIY7bAw9T6qD+refRJOy5jNI1rk1G/Jzm/B39okF6OWB7nPh0SfRjCRL3D3Q0Xsjn7KLJ3FP7G6E6A'
    b'qmhO59fWJYwcmuyjX+N65WUbmMY08W366WqC+fS+pd90qHUU65xGYWbCF3VcyEBculDqS2v3kNTYJoZy7PJy+/DLEbjbHp1l'
    b'fNbDsXCB0vZndry8HSNHbuFuMRgX4QJnlFBSe6+cJe6t1pDnG7Q+qmPOH8RpX5x3Lym73CAjVwBfYL5PlZif2WTSgcJfhUNf'
    b'9GunfiHH2hJRyTTp4HSlasXKbruqRXbvWUjk8fULbf+xg4I7+MmgYMNfoJZy+0qZpbkxMKrqZM2Irl0kxEAw3WrqwFC6V7sO'
    b'woay0/i/DbynyLzCwizClVVck4IQ2wZ/uSznp6AOO6xrY3U/HTYboEsFEBP+XRZaDMs2YLs+DkrzHdM2RT1eMfW7Eaj6SZs5'
    b'u8jLg3GjjSsKlGELDOlpOdAH5Zn1AhJ+db1I1F2HpbkXQlyUvh3DKM6OpWAbExAKprspqfa3Oe7IpPmRqf6i77+/ByaDl5X0'
    b'2XSLQBsDU6ue/6H060NRFnMoxniJxWYAB2+mn5tIlXVuOXFUlwb8yV6+Yfa8FvSR2m5WQBYKiukTfG6nnf+ngaLCQExgWXJX'
    b'4+p/S7UdSiWRGo7eoHgPwnScb8F5N3IOhmsK4CQ735fnvLJAQmj5SSWb+KHn9kDNZ2fAAXLbyw2D895/YRhqB2Zz+jlJe3Bw'
    b'W41wHuYVnkksXSQ9PqAmYUxGrtOojqrGl7mMfX14/uCHc99q7+QF/LPa0RgeO57tMrMunFN8nobodyeHehjH0ngfBKnJwjzO'
    b'oDLc+ZHhL2gGfdXmJiHuh+x8/hXcMpNUaKJhM/3/GyOvWBZssJpMXSiJYpDirYA3u8L4QreTgpnD4hFndr7816irKjsr2Bd7'
    b'xFOYnDH4n7DNA80hJeebkiovhQrewxJNPK/qWTodaZDqJduKM5BbJYpNNUA5XjntyPRzbTXWumEtt5ZgXuDk9XoFOdTPGBEc'
    b'ec0uENwNtglbpnTY1XbXH8dWNbFBE0eyEvulVLKHe36Z/m93OldbZmEEofkIgTlW+7qOescuSlYpV4VFtMTmJCV/h13JT9fs'
    b'3Xv8BsJrTHvshEaWFiobqgpBcvPl8HawMZd9o7LVwD1Xex0yhtjm4aJ2T7eHxDpNzuw+9rN18NJtAvl9lGdjRJUHYw4UGVKR'
    b'3vVikZIEAT7sWKywpn6fzv43MkVbovH00TEzjodOmjsHpNMH+7Ur4Mx5FJdmhx7IZE+bTL1NhrOHHc2US++SjDevqur+frB+'
    b'MKl74BRsbvIQVGvXi0TOFLnrBvYfqKNsX7TkpRr8AK7VwQK3h0UvlgPBR3/D+fvYEyFxgo8N4UV+BVfA/xyoVTW5i7+4/Q1o'
    b'H+/JTrK4h8rZ5b2104YN7kdSIIets7X/3HNhfVvop4uh8fwk2wrK7j6q2gaiB6acHIRTO2uMMbDS/7zfHl5SOie97HcuKKjj'
    b'fYYLj5sIxY8zPM6ZPOOoFth+nc+fTRfNi4mtWM5/zv2u8gMLxHy8rTfTFpqYhr1MNmnJ4clQr56t5wIt+47DEITwoqgJnIBQ'
    b'/NDb9WBmorJhTwuADQZAux/svM7yhEJjnj11Ruk977rgBrqp0/Fn88Y1yDtoXCdOqNyy62OJy3q38erowpP0cL2x2Fpn21+7'
    b'VHJtiZH2A1HCdvhFZiEvZDpyLhzTcnqA9KC9C+Sw0zTtIvUdjDz+aIaJnj3gvpknzicamOLuuhYNqYp52ziK4Bb9Ig7PcfLG'
    b'mnKgt93Mpkzh4aIzTmLl+cHaZ2XrajtMD/dfjW+RlkZb7cBj1ZBD/1vVj+TvEVMF5am+0jrIpm9cB2ynPyIdzKiLHPnTb3MA'
    b'DhvY04YEafMyQ7/JZsiINqp/7JjKbs/OMKri5/kZolnE1kMV7GqPRAsJBWmYv1QcXXi2h2D38wAgepmIgOHgvnthkgK22CBA'
    b'2e1zrJBjrpbZRhEDdDeDwtnQpOtj6J0rL3VBs0ebKHbpwlBxeYyRe+HW2FS7sSWVN6NHu5OOx83PKl+XEl6oXR39QMFy+vcA'
    b'W7zCamXFnXCRTn13HreEapY4AXIUhodlQfw8H+UGaa1Gcf3uhtVGiRAIVVmJCEjkZrg5jnS/aF65t3LyVWYUJ91AKAGCTjTN'
    b'x9gdxPZcd3U6ZS2UCkUS7R50pWWcKr40LWSSwk3VCAjUHgzBTclEq7e+K2NSdlR1WbpwXcFXs6MjSRA5JrxRocjO/9E7PFDu'
    b'xLg7NYENgInZRSxe+GgrRMmJscvQaWLj7As2PrHyKyOhc+uosA+LUsZrhSif3p4i5wgDRQdnfjisrf+COhNwTUOF7FFyTPWe'
    b'nnXNM+ZGLO5r5cSXIA7jANZ7S3rxp0vk6vouFpLaw57FMm3YPFQort9ynQqbOM+2p3mVjFID8rRq3iocvttf9VEGd9WMYs+g'
    b'X9qqu02z2+cGrP6P+zaEYm9IuRZkveLuqx0ztQlOdj6z4x3DC41o/uTTvniYmmg6HWACGbxEKnDj5HChLTcMyTdClf87CcdL'
    b'XaR9nX2ranSL7str2dzDp4n97JTrOVDmObEoyMdGqLFxQodGZV20SfbHrByGizwoS+WUsJ75g9HlVtT28W40kZ88c2nUptQf'
    b'IvM9DSsS+GeGroY+oFkOcKn6snnmD7EMXEpfICjt/YusdoNMVzoqJZIpcD+/ruRVaEWtdXg8vY3tmowMJlLMifPHCk1rtOdF'
    b'afhCOwUOTdKMgC31j1OwqOetC+9rUwcB3jV4LLrBY8sllmUZfrW6pyHEr8dzzKoznJ3BpDw16MOxR1Lr4fOra9+JrWA+9Tqq'
    b'KXI3wHtuqVy1evhT/HvtVguB91Tj3Ou6fwi7e5g5T4DOaO3YezmjIeAP8+g4QRsJxv2/3rqMI9sxm8JdDS+DylNi9Ioxu8k9'
    b'llhnj/KVyyzR6Pu59EnVMtE5D/xSxFTTb1WtWG6/xviDdA+vmbZYxh++0T5j8w1EL1fdX6Qnz3onUmz9wyUaionSTTjlK4dM'
    b'JkfpWodsriy3mopiKugtWysYHnzJUO980/OcS0H571t3PLaVS2kmcdTMwH6sJS4e1+AoM2n5NJx7VPep7TNWlMEfugzNlTpg'
    b'63eHqhUyau0MQF04C3wb0iSjKrkmFJcWRV5/e/o/iblHJhIqYQ5BlNVUUgUbdhmh5bg5XQ6eunujKe8mRE/0aQ+uTYM19Ji9'
    b'xxTNQ7HSt4J06qvLQ/9MdZ6h3cHH6NZ3lFJb/U8WaQ1tfmshKY6J2ORHa9+du5yw5kYTg5Q1JgtWglORGppYxAfMdpLBaxMv'
    b'3PMASn+fkImnCclKSBYSv+ccI19YEd5rKYqe1iEN0ivWoKGBtO/L3uLkTFdzyB0Ao8vzIiWZnzWqp6hGHfUiAidoELqPSr0w'
    b'UMoIa0ojsIDzualnl+rBshWciE/f2vi1OKIKoXceRoSvy0GMzq3hApLbbILU4WlhJjTO5YLQYmWUtQG0aJr/5Sl9qlYpgy0k'
    b'ty3pOp4JGwbBi0XOSXF/6voY1xsByL8c7r2PtjxMHebbhM+ltwP2Cp11K+Z0I3eBgB4P2eP92ZZaM3bKtEY4DtbC/RGliBmW'
    b'GY7HIHNwoZ0wqHdV6qykM+HByeIMAxofgEriKqOKgG20k9qy3atz3EZM4zLKknM+cHt8dJ6bf0NuJgP2caQUiCdJ58m2/aSK'
    b'BUaWroo6cz9NnjKEOPLjgvhhFuXLundZvmHnEYhrfXluNIc2rq+E1UcKuKgX3E8SrO++49rfd83aWuz7VGVG1KyZcvaH/yBT'
    b'MWRRERUSYGyIZ0p1iy28x2XnhwLwtLQ601pB6kYZEpXC0KhJAozIqL/xYbkFnv0aLBQeH4ApRa6DdCwpUMRZSydvTpyxg1hw'
    b'jHw945WgUclGn+9CsJHk3r/Y4rlRjNhe41ZMXQzG4HriH3E4tXsrMliqjQYXKd2YK1fonvbjAdH5k8ABFWST+bwzf1wO36ou'
    b'FEyJh+4r9OC3MGWcFVY2irjJn5NPx11qsiNyZ6iVnqDf2qC9F1TdpuVfFFXyljYW9fyu/ti98PxAFjt7rdIROvYaOHwxOM1A'
    b'qiFdyi8crZU85bflsDPSFaue1lT1Ohn/EmIhoIfEuGHQ2ry5h/touckO0w3KNcMMgTF+NMgVJctqckBQicrcLJR51lXYGv3f'
    b'nLmV+fPhFg/KXb2laMsMcNZznz0VBBYN9nHdujuSSevmLxg5arOArTBwTOI7h55EMbf2Q4p15O/1XklkERhpixtk4dnOnR3K'
    b'LqCmag+74+mtfakJbhRvwNPvDf8NtS7zOKjnZnIUTPfO6y3sDzKB3rnSq206j4UQD1eZA+jASuy6obrnPK174NrPfeZ0zVqV'
    b'OV/O5XFHsm6aMVELBS/L5hUWXXxA4qL+hirHeYzZS/LTseOExv0/WTc83raDmLMdOpEQpS83hcAWoXBE3waogUHIS2WhLmxf'
    b'EHDxRbhn0v8+iR8lg+2iSExKGAcsQXnasHX5IXhCsM/9+9dKYBqDDMHrM3BEsTF3RZPg0LLeF+rhALjH5MEgD10wiLQxPxUB'
    b'67bNkeA9L8bUQf0aWy7VPB+5+K/lnYYIn4mDUVwbDRVI3uWYDh4mB8HMyy2LC4ze+1NqDDNtc7dezRQgpZP6OxEco4tefzmM'
    b'sIFGXZFUzBbBIVyMjUQSHHZjThbOeYuGMKCTu8gnKDQumqe8wat/3/GdPSpgo3M2nCdASkSNi+nhpQjvi7GVzkP5Aiqoy3i2'
    b'PC8wcf+8wvAx6l2flLl1NiFSvmOItqRVMW/YoPyHf2xrg9wpl7I+9pQMGyokmHHJEUmr49+4MNX2PHGmZeaUrE+jT9EfizGP'
    b'rTVR1FpCLWbjtEKyi+pKUioeXQPEy8ndbeA5bInTuvq9Dn/mXoGSXWB4S4ydl924AG7oktBWX3S/dBC3RtN8VmvAlgiJHAZQ'
    b'UoM9oeXanQe2boolcjwZid/29RonPKEcp+Mi59VTDWMgokAcoKuAWoUb/95v19Fu9jCQBKqbZJOIy9Lg3JvZE3JQRcBd2iAT'
    b'uR8fjx56BUUAgxCw0xjXpXzF5THZ44FHyTIlJ83wW1WqZ3WZEbIlHio+gD7VUWOIFerUmsJsziXjgQ7LBUbARPwc1ZoavgyZ'
    b'S9t6bPnXEdkHU0LUrUixONsuVHfmcJY9DXDtd6vA0KLlbrhcWCovlhe/LIRQr69r4/4qjcNVCH4FXS+L9vLBlEwi7H7qxUyi'
    b'OxuTJm5bwHjkHHyeuJflnStiHc/TlzXKH6Hp8WGwL54vXzq98xdsz39EsSdDHbj3W0j0EYWnAJYFADODbZ2UVyb+95g8SCKq'
    b'2vTG05C+HQYPNRp95Fk+DYdtbguBafFE78pBdqrrVYuhDDmh+aJuI6tQewJfYM+Qw4Sy4dNUynBJxHdVQR3DAZk0B3EKyJNP'
    b'eDmwBg/p5Fto6jIEhqr58C0Bt1hqRx2HCuFAa2YXEMdXlDZZeOvfAT6wPu3meCznKqGVNyUWDY90kYkFK+urRxuhFcek6tcW'
    b'2zSgYLRpeumV0vr33kaxSEil/dgRZyUu9ha/YmH+rK3+354H2bOYo6JQ1EAkC8Xdz72LWT9ieXuivAMNZPn0P39sofjMDyWm'
    b'oSM+cSTlAnDVcw513KIdGLGJcAXGM2OHUhUmL7YPKzlIs91oBu2apfo72hNrzdDe4ChNtBeAvWyPdUgF8E3qH6tuoUNdipOX'
    b'K4fk2pIQokJU5mSkOMRVdDByz/XiSpw/d1Sqx374xqYol2tA50HBTG2wgvE8RX7Czta90iHFnfbO6dHnN55sAdaYa/SUHHez'
    b'FLlw1nc7AFztiPc0sbVIODWLq7NN++kit5lQlVqtGy8SL0r1imixp55cW7JqiIG1+Qv9gNXNHWsJr0qf6EMLYjFa5Zbc8cly'
    b'2PEJTX6L9zRVr30aBeT5LMOXK6ZaR5Qj5/lEV9aFoh6IZea9cxkdYRWw31mKcs9CYqxLUIYo08xetrlJdXMq6toa+3kQpz3s'
    b'N00yl5YIN8UwDdfSpBH+12vgnBq6itutapZSW/JAsNum90TUYkR0lC7wLSCP/Nsx2Sd8VHyca2D3yat7ahuY3C/YTIzrzzYd'
    b'TSHFYtFyoLcfTQQ6MkjTtxFXg+R1dlHF6Gg54t1JrWjV7WyzzN/HnYsCJ8UWh+cGJXvTvnE4hbyFCRPXod3xD6y9VP64wc4O'
    b'La33IMfnu8UciDAZ01XgIFyY6+p+p87QXecm7rkiLAtI6w8YcKh8mVDLTeU9ono4TYa8bI90xqc6incle95eIlj2JLhW93Nr'
    b'syao6zx+8fI6niJQrBrBI0iaXGxLJEPU1c/lNM3zv2pqB8TgNki+cf0P6og61w07yEF1VbYpgqJBho/KVBd38m0p+KjOdteA'
    b'yV/y3aVsfoURKRsz1qLHgK1JWZMU5nil4yeH9kluhUxhin38gocLsY3QimJZNR7/pWt4/J0Rr6L/VQ82h0tIwzJJNIs7By+w'
    b'5pA3MmEWcM/xPpVzeOASROUMiBSp3Fm+PeaxfQD9JkMX1uxNeV1g61ud5Bl4CYGsOU94LjQERRb+RWA/1WW+7ba36ACWkEft'
    b'jC0v3WHRK/BK4e3wiXKXk+QQWQwg665gxlj3/VF9oXaIUxzXzJ8HV0rBmhMFJvLcjYvR/iNS2GbpteYqzjvXuEMFX6lFgaCO'
    b'SSXg6tfyV2etzJVFlVK15I27zJlvFKAz0s4qPGNVLyFANTUPn53aSGY8BVtE5fBuyeL6busOcFJI/TpJ7iJmuzCZIVaY1ZbI'
    b'563TZPbMEQFNYy+v4epQSBl8K1Uc3v0LKt5jB12M9LsOsZl9twQY0YZ9ehh7CnOYTOYu3C4YXvuaFJjh3P4vdDVKctsIaHJ8'
    b'5jJ4UsNw/hJg/YP5nRiww138dQlEJ8/lY89MbvXtSdjnXRBrgjmauBd3ddFje2/udhSjbcol9U3q/7G0gFy/NqrgSrLU3Xny'
    b'Cf+nNBBMisg56OTGcNqJcj5o/x/TdErskw4HOymMYG2vGpxBsqmQ8R4qZbMCa7P0jnils1mRgBisTkSzslUBWbU6so7UL6I4'
    b'/TrRdmCUXRGFpMH19ixB0DYgrf0h3BODy5dN0KHo6BlR99v/RdqlUmK5E+EBfX+nAp+keu26jE3b/l/+iAXcj4Eb2OUjawJS'
    b'iVKOnZqieMNJXLTqjJm5OnGQuVv46vONO9effmgW423zM5XjORwJe5pdkP7OvmdiezpaP4qPhzdBCG1l5yS+YuwXVCTqD6No'
    b'gF/Ixgr3u+cGshTA2RkAuaWQTyHtpyGb1Vm3eYa5xfW05r0nydJ2q0ytQmRJbQNbP1arkbHztBQhyUdJK7eviGNdBcBci0qP'
    b'/nsJBltp1ueZu2afVDO2zwyPFLLmKtxyVqr7k7v57mJZfObSIRJ60D0GpFg4CFZJjeYoyyukgc1rl9FoIUi6HbpLQhXRAZ9W'
    b'uAuAUfdn+7SaiX44S8ithZOkqu8QuCCYbh4gyNgwqtBMaprQjyovcc7lu40so7YS+tjKFDZLItidh+Gk3mPOxrE6RV2pe+II'
    b'VuknxCdulAaiA9rCu8Vr6rMFJ0q2f3+HoTVtNr79tiEBo6TKda6wIzNhTrY0IZSnI92NsERGiFvID4oXZH5/jP905NAAqrPA'
    b'L+FaoKdxFxgyrWJL9syCX+5je7B0y9nZVdyMFFOZL4QSbp4s/j4TgYxoAEjBunxu532fmTiuwHvG4WYFXxJuJrnx804JSuGX'
    b'gXU4YbubUxPn+I1NsJczHJwXe27i0bU7qtEEyJmrSpiO7wyaCC6f8TIlfOACo2+I20RG3G3t0djhqA6rMxl0rBMHYyQCvzE/'
    b'/aXyZ6seec9252PFoX8HajE10HneG/YbvpU69vNu2PUZ2DhTCSxgfZh6LkhkMtUt9efiNAWi/PwdEbJOJyR3l8U8RKUtSzD5'
    b'k8u+/1WxeUfYdmiA8tIj6sqdawK6K+3JTUIyCyAryLEsFcXVXDAyRcutdvotXzkonB38N8vQ+dKkWpQ39im+jitv1NeAtwiM'
    b'GWjXXZkByZhyCbueujs7k/wTtPBeJ1B7DhC0KzIrUMrxrPbQ/CoBnvXSeovjfqBS/JhiMLJG4t9NraUgAsQAX8uIqBzMCd6k'
    b'RNPr9ZKtEGBhjLQ7qbf7nqVF7tQL5pFjTcJQyTdiYZP4RuosWFFTcYwdjJ7g7p16meoFo31futi/lnILKUimFwkXUYZVT5YU'
    b'NndD6pj9iF9GNhSdhDP5rK12wGMn2vXo5TA+hQrTfZVW8q2TIn6qZCmLP4+G5BQS1c5aGNnKm0RdMfRTic5YWSLr9oYs5ZmA'
    b'4ZAXRWlye1r+A9DTvaQwREi8tI5CJIVv9J/YwISmByZm523fci6fCiDzmLCtEAU8ewJ6o6d2Fo5lxAwAt92x19Jqz5rB1qyI'
    b'/wi0N5bEVPfcTMSi8XrbALOLr1RFKmsfCwBQ2CCMC7HtNEuxWYT6UrZAa+teL09mmpdMd/tsjyibl0oQ8tLNtf23o4oluOT4'
    b'yjyd46H+HaSr5jrvfYAFtG5gsnt+qxDygHdZl8Cug7Xu8CRblkq/Jpym7qdkBEDqWbCfJZhyzAUWOepINwx1R6ozN3cULwAU'
    b'/KO6CD1dEqdw4IesTBcVUCut65fUYe+AVn0/Rdnudu4kisgQoevRtdwRwDa1gDKY/bmS97G9V5sszvwWxDFTAhw+y37cXCs3'
    b'nI1qtRAk245OPf8vKlY3M40TCCL1RIwjbhspBu7jmnKGsL5hxPP1pnn8w3acvW80u5nJhGeLjzTAjJ0uTo7xYhcaXjxouJnP'
    b'36SZrEfCFFogTtopfJK4rVslD0UmdmVgfuW9bOpxR9XAz2WrZQF6aCTZKG45hny0BVQU8NQG+4U+gjaT4mw6xTZlNEnTukDc'
    b'aBrjXoFQSIOWYUNID/VIGcN6USDh/IQ6COwEfeB0xDnghw0iMZ+uEfyCjqGNSg3xbAkssdVWkDOobFq9W8ldZbsEHx/H8ySj'
    b'F3Ntu0sp5l8RFmwBQqJe3pRP2rxcbVzHGTHd7tAoXigpGjOid9qhOB1Fvkx2I5MfFIrnOUbAKeWx81vUo/vEZUv/ANB4+Y9T'
    b'YQj0Qu91xuhSLl3jOwuzFFHrw0cV7o/MtyjvcPFDIyCXwJes0oq8o07OJ3Yn0SxwMMKgEHnEGRXxJvccAhASmDoNU3zylW+S'
    b'U3UMTnVqwxxc6zGXu3h8uRWK43LaRD7vRs59sjqWdHE1l8JqXgT6ee0Ve/yQ7YTJxtIOELP4yjqJvLZ/M46ntjj+A2zet4mh'
    b'Qr3rjC6j/h9LyU0F0aE4X8xAp/QYYpW9Corihhg49vv3lUAOryPyLF5TfJN7tIiNUH6Qt/foHJMdhq+mVcDCkQWK4ttLDJ6Z'
    b'lDoa/gqEeRnF6gw16DNtplMNhRW4m2tvnXoR9mR0PmrdP4MPKQKoV0ppr14/+F25kIMaBF6Q/REg94qzWKD6hW3v5tXLFPG0'
    b'kky3ZYIQ0uTQRdHyQOVCnzi5oQqOX7tAQTgu2DatEHQZF5gDngbymUyTkq56PVvG767Cap4H4iFfRGp7QcD7gzRvtY4LDmfJ'
    b'rPveTR4Bj/oCnuj5IKFm8CpVrhcaA2YYpJYe/ziGtZAmIKFsduixs/Ktw5xUrqHLN5qk8JHsCc3ymvQeOI6r/ZpakWPxI3in'
    b'B+ukDGSelh6Yz/3vluVRVenug3TepZhSZzfm0QEKrdgZavbeSLSKzBP/tARlSYkxT5/TbVx5xzAwvIq7S46//c0vRDqlyJYQ'
    b'p6AaxxJoQ1Yitmv7Mqp3Q1TYFBbr0xzPbyVGwbKQS4n62SzgniJitZViYRs73ew2bJaVxDLyrF/XnnOkiv4WP2lht/VhMWgg'
    b'kqe29unTFLLUOrlEtgKVHXlPs1J1p4ty+2TjmO+wgZ2o6OBeqfbUgt7g1AhR4G8tZAlqANZjVmxKiiZ2m9pmA3XKjeO0O5oy'
    b'nIYcaz90zCKvxyIxmggdb1sGZCKvq5ztEGhhUjQBR+5FsR6PV6SQMa1kA4KSvJHQGI8CEGnyieZy+SFPgJHW+y+xfLjTNf3S'
    b'YJpMjTPWmcLM4/EVDaG9DH5O6FWNXs+BVsija5+u9ki0Jf/3UWBBeSX+UCorsJ6pZUDwVjiv2OHfvZM6wVkcuE+U3G1c7r56'
    b'O6VBNGxJiCXEOp/TEeu9QwCtAAgybqV0dBCLEEQKHjNCE+t1OzOr7PLFcqsxl/EDHR3VevFwlkS89hCTlVelsLkJvRIH6UUK'
    b'AbZ/5X7iSXuEsgChDKG0eO1xQRTUwTlhR/o2vdd+JTdpMTbwAwPJd29v3oGHBBkF+P1aTPjL2Unm7TxeyijOWksnjPXZaDxK'
    b'H0LQP0Mj1Ntv2pwFRP46Y1C39xdRkJs4FKaSKHzy2KH6ASo7PddrewF0ZXlYPUpESjjW+eCLuIC0h71QLzFe52OBCVsUTP84'
    b'ejlt5sUPf5AgY1Y1SZbkT5dhPgMyiyogjrqAmdpssHBYA4LrkH44Pe/mbRnr57uzeGIzgqz3dFoRkcrb3qsMRZW4rlrajSl8'
    b'wVaEdn0m/n8EtWXmSV73kiqnh0mXdeuUk6SprA4X3D4Y1+ICFR8oCBnVdDmW1cJ9Ld1rQHLoYgwsokdkSq/U/Fg++KNUO/g4'
    b'z5NRiLGXakIJ7IzjR5X3IafmyBoUWwPdJOjNsheVpbVSybsa7Kr1puNTLrZdNHV+IvTuFXsGXBvmM8htP2YJR61lzYNC3AMb'
    b'dhSrXHER7jEdfg0QUtTY5VcoxqhBPBzYvakFtbJd9qFgalAeg7vGiN/kWp0n/diDtp/B/DjxFnQU/coBots6H3VNHOAtDI/K'
    b'I8JfxeUmhqCcFSnlesLqrj/eqluAz8J6Vf9s54v6gkkMELBovK/I8aW+Bfth/nXR/IZbsTCwDBtuLDofdG0hhlf50qA8CT65'
    b'5YgtVhuj+/dM9uieyZayHDrHfK4XmKj7/Ld6QWWI3kTue2/rcHP1DC0MOpf6XZ82BtJPdqqCwDY9y+37HBmIr+G24TwFyM9l'
    b'trMoIIAHBvFWse73UrQryfy6pRR8MczRoJ7mPvcOOuK20rMHyLxbnnbonxdHkXalm408xNJ3keah4ufvgkIKB6XA0qVTplFZ'
    b'1S/CtyRG/gtIf4sVyj4hb244bADEddgIPsaGEDtuY+OJu8Q/wWEeJcL6q3YRIBGkUzxGiYpnrt+QRF5s9oqjC2mnwFclfWTw'
    b'Kn3VAZt8x7n8W1Gtdd9LMFolHoXEfWfxK7pHUVCVNi+4NfWqjfjP9uxr0u4/9ltHm8cBaADbiFGKhX77G8A0T4OivpcZu/qa'
    b'S5QHjgRDCdcjAvRzZsn+FjCoY0NBgftHzzWOQHlwYOC/GdFO9c8i6SbMrOdqN1bHS8SGTTqJId+mo95wC6E+fALr8YCWSiSi'
    b'2nsfD04aAOO9MEPScJgyqAy8DMx8BXAxoobFQjLzhKiX4Y0eunoKsSvIcHNy2/deWGUSsA5ngcDaKgzW98vxTBHFnoDpY+Eh'
    b'bUBS3U5pQB4cQlEAyihp+vwhjWjeCZGrSf29qfTH4x86vBiJQRr4uryWlJ9gUmdfvYJSJq9NO6eY1tLeVCt98CQ+aQu1972Q'
    b'FQqyd5mupvjPDVY3Imtx2gZlwG08p8CgUSyD+NEaUZHjzVD8T/i2a39T9khIf0B/0TOl8FPFIxbYWXpZZoMwhplS8k5vC49F'
    b'aDLaM64V+9oJgy451jGIJxlZdl1F+vLoOw79o5JllWTu9aVJruzmN+FnO9RkRu90NqbDPTS66h28qh1N6QAp0fJ0ARI12Zkv'
    b'zcBGR9IMCG2bOry7HfT3OGXeWJ0FAegk5Gd5udNrqP2PTTKzvnFWNenA+2+4frRBLnt8SA3O5VnfCWRvinmyaHt31oTUvGfX'
    b'aSFqQBwziXZnsij2pO8mVIKb+O7cbStDbz0oMzUWnKxyyzNnd1XUR7eyPqX/jCE7+2oOzx2zaUeYKjJ5Pv6AhfMjpkIZeFJZ'
    b'QI6RipqakJGWWwaL+kQl0ZnB2n8mctbOUVFi4x8R48JdGpQCObYW4DPs8E1jX91sVmp5IkIjAzOVmd53RENlKqkvzO9XCmn+'
    b'BxL5sAS7GpBXwvaJI4EkF+0NblXiYrgWO658l/O5rabJJLf/qKyf6OUxXPwT0+xr3Ba/rnXQU4lb+kJpWsE2Avui0Dvrx8XX'
    b'MWa19Yh89YUsnONebXzooFvN0/8bRoxVyXcbJKjA++QCGSAeaXwePHCmwWQZRwG9ISMv9EJjjs5Fur/CJoZLfxroY8tFQeuC'
    b'qtGZqdFKV/OqlJJPwFriZfoFPhDb+iUxa/4whN4Hh6pvZ7fgMFBoa4GdGixE3hpY7BzEkOrnbjWHndtkuM8O16WX7xUiCaP/'
    b'vPHYD5z0wzrFzZKU7FFbE2qKfFTDtk6ausBCTXaId2AXdZJWRjPv0ZvdV1Nb0/IhxH0DDln6h471/2frPyvDQvyXgLgPUcYc'
    b'Tmz16yhQgrxoU7QjHGAEiITG6jKJskDjWdsrIEM/C+J2N7Wbl9uQdEJJAvaS3vSbFCWodAjaF2OaRN9GIgc3BL3VTmmGk7Wo'
    b'CiBKLUrjHlvzxuPAAnw4QUissEMgAs1z0rtneIlgHjdI48Cnyos878wkP+ejwU9O4JvkngDcmLEhvo70ZbDY1VIS/lntOFDj'
    b'gImdGITtdVF+C7LhCAr4bDypCurbg1BVxQQgfEIOWlf0ev4Y02+87J4o6MqkqGxZAqZY2ci6KmyfAMjAJY+TXDhL/BFgwFrj'
    b'5R3e68JpHqNwqa/a2aDHLwWXhmuXzZy7SYe+BdaH/t4mBeJmu8To9+201Q5sFGkKmRBRbRm8L2uqR4NOGIlleroKzo+I57mg'
    b'Un8q3hrgIPPlt8dq6fjegry4sTNdnoYWn02nKD/DzkLn5zQ8jEu3Xxrr+8hDydVAZn1qFwcCZrWhTVfsQ8MNV3b+L+5cRsu0'
    b'Yns3R26JcIUm1PCbFTfF9hLISW+LfCXurIIW7bBqIiSdzfP6OowgFkEc6XwkOa8gbMu8HigMTYijhAEPM6lMOSu5iHhCwfts'
    b'JGmr+qZeicTuaswtj3aHH395y1X6r/hObltpJQqYx69z/GcqUbuitQ7U1ctW8dEUG6v2PxpGUUSFSCFsvzfV+/xcbJWLdYQC'
    b'mDK696GqLUpqgzn+5ctq4uq/R3rdBcza6EEl0ukASi+TfCYBxVppCVZ1CXi99OjIQyLUDOhoZI2SUTlUQZmL117dfAoeVMXB'
    b'AiHpKG/wIZ7iPIuKGcWUIisRXhhPQ6biA+WP+MCKJVTWmlQgxsBu02QC59EYJmA5DJ6Ly8NuWau0P0ucm8REBKb/oKa5N4DV'
    b'3myLSxlUOsRo6zv+WdoMhKE6M4cjmH/n6Z5buJcYy8F9JL1ZXEmOXRnCJyRKBQA+Z6flNIg3c4J/2dPMT1tYehbZUnvV687U'
    b'AqhpMkP+qeGFoqlNKtIqMB9vUuEkMkVNHLohvqzkpO7pSaUgswnsygzhJl/m33GBJ9YJLPMC+Tzib/n8M8DpmA9uwIFAmGrS'
    b'zVF/nFlTN0wBwAholZ3imQEBMiTzI4G5xO5Y58jVscfF10Xa0KC8eDVNvtClxBLoddp/n5rTzxGRP//GrVzOL3Cka/8aYul7'
    b'kvd4N39oRusEEaDGoWsoC/aP3wINS40qZ4p1wX4/gIKw/6hK649LruwlizwTIezjew3z1Gyzw2OzBpmVFOMvl5ySBdQ7vlUE'
    b'iufEe6ydrRmIVVhnoBIpQ0t1N8tNWwssNpKcKjXPTQDyTFGZMmcZqjxcfgEfknMl1KEJI3dxNaK4wtSQzmePvillljSNHlgo'
    b'WOKsSzrOX4sgZF/zjIkiDPMPLS7R49LGeyy71v1Y3iNMo5WVsPNgO0G9nTg/GuxoBmL4aV0WYQUHQA4stmMAvQtoztbtkmAV'
    b'7XTNBcq3XeDWnVNhhkjZYEqvC99a2wIqjZdxn2OJIutdGufuhdyDB7LN+q4N9sge75X6Yom2htR33EqDxxwMpKIyr5Cd9SEt'
    b'R5xLJThAHcJUqHqdmMl6XsNW1Cfn/xH0zzcxfz3d20xcJAUz+dtv8CRiEQpZrGyjOpEyauca6Z5AzhzkBwI4waFJzPvL/lq7'
    b'VCQqj04uYvfUgSxZKUH+0g/PozpqKdj+DA5chAwQecG3ZrY9Te/4OFZj22LL5ezWK+YVTFR8+8SFyzBiNN/2YWT9tmzpcvzO'
    b'QLonP0LN7L38+pIg+pbJmOgqGhYIxM7OgczfmR0CarBd4fLF3wG2Fl2l31pbOMgww1QsXnheJNMucrY3yOeyJDr0IjYmN20/'
    b'qmvHf5Brhc//LHThphOkmU2O4SJlh24jb4m60u+HXxDkejInp9QROk0QgFasWjpFN0Oe+UybTmuDv4TtQBg0nIoViHqWiCCl'
    b'6ZPG5dllJ58mjMYH13d1EqSG24DcBtVLGWDWtZNDXm/LyfGKRaUpK3mdI+G2lSdx92KlpP5huJxJbomQqUlM8OtoppT+uYZN'
    b'E8pDh34mroY1WwbFSUwVjtaU6GAqyWznt0CALaHDJ5SAvfYZ9UxcHQM58VvLS2uphL4LGfYGjBSKKezVNjeggqD55FIlFftT'
    b'Y88DnVw8ziVjWaNy25aTOLCF5qRX4P4G0MbS/o9BB2dZf8eUB8HFDVxuiHtEfjTQbHAyt+Z6/LTBvMA02gBtvL5G2jtEcWwB'
    b'95CS0R3liW32oaLscu+EzQhGCP+rgyAMuq6G97cI+RpuPYZ+iAcIh1O82H+0z6mFsxkEN+vi22XwgN6VE3ZzvTPxAe9r+ZzZ'
    b'ysmc5p4PQyTYNAPN+naiDRTOrxNc+5p3Yl3WwYUwU9sbHx+ZOvFre0+L1+CxxbzgNmQgXh7m1KY8q9wbkjv7tlLzoEoSTn5m'
    b'w9b3JN3u93fRWDpTGRHPt++l5HvcT+7tMixNeFhbHrRY/811g9y6a3kASysBsBwDYscDyL9GmYG7QQCkaOPTK8K96ycmjNFc'
    b'YV/hxFRHdRdVxWiJHIY1c4bnLFkPabEEpTft2m6FYwGDEZ5SZcwJSuMYBb/WG4Luy0EZ/n1kVlP4zWaorQDcbCxe2dJgW2+a'
    b'+zLfBLkRv2D5i/81tdYGDhvebz4XOq2GtW2V2GGjRga3JnmywfhEHCCEKOT2D/AbVJVkSL1oSNWlasRzbRjoM2QlUzMHa6ft'
    b'+IYo8M2AUo6ttFNJF0lEA0zBPrYkxcWf+rl/3zMnS9TK8yp8BoLNewnIlkNTaLBG3EgsoQfIELx0TnK+n54ahXlavpx31WzW'
    b'hfcIHXDHIUkqcIg8+UemZ5/IH91PqK6utWZp9cuaHNeW8OZ1pvS7hkh2yTPgI8sHCv/lDhc+pzctAe6ypWYhpIRbfC7QBxTj'
    b'S46dgVdlGKvpawo3mdjFIf351Om0ld8YmFigDWCQRI96jAn5dbD3l7WXq37icrp4aek1z4Zwie2oHku7Sgo1LjLxXOY6eErc'
    b'ACgogeP4wXj9HzlIRuSKne2+ckE+xBuxCvt7xf7wabG3+ie4o/lZDVlkhLcZ8LlM5RI42QvfJnD0ynj5URlX3pgIuusnnFZz'
    b'AKyTuPlKPDj6Kw+ZyjyPdrTCO1R69MnbwRhSxJsgAQ24Jy44+TvAorozLTeTf0ar71gAamjBpvtQcyMB4cjCT6LePZaEXM8z'
    b'WO12xDeTy7RK/I0RafKSeObpO6YiSASVpIdAzOr7eLuVQsDSstidpSwMd073qYMx9k2Tl9QQufuh7XmX/4It1wiUnnPEa6ub'
    b'SO+Z2x9tqYP4YqivflVtSvgiAfwc68MAUNmWmUYsteERjwhuUFC5j/+S9UHEzhJ4I3XoXUq2YbWtrX8kG/cW7F+E3vNakjxm'
    b'Pr57h/nIRgFsidCDlCNHSMeaZDte2IlFaJINkn/LwPPJo6nxtNsib/Uit5ByLIjFn4Hbpbvo8WR4ea18BnaaqsYJQ96c8bOW'
    b'0+lGMC79kcBpxNkbcvQCQxqVSnKiPqpViZj+YcQ+YXu01OIDjgxO3vvt5nxx1TzlHFOnTzGd6kbE7jEqgHCLI47Kx+6LFeYw'
    b'P3pJlD6peX3hEPQOia3ZLo+sdFNvnmoJ9Z0D456faoWGwL2PvCm/OkJYuuOkI0JpYIkcbcyKyPale/Iuh0hdSoZ8tc1fBI3e'
    b'zFboJJJCtX9n2S7bO0UYYYFKjHg/UyReuDGEyTFddJaG3cAdQey7Im6YSkdKTWj6i5mXexGsQnz1prEBwuSUE1exQTu7HLQV'
    b'HZKafXcMa8o5mlr58qyEdqiTwlUtlKxKGZ5xaaFUAhMSmAeDigded7G588EWqggqpQXv4y1ofCgFmMpdJcNAcd4ZQrcXnZWO'
    b'SHdx6YQps1HfeHC1o+lCd1fNqKPdTcW33CfVS6o1aUVEKA1HLzH8JMZR5S190IZScbCJjU7H2OhjPeLctOU8NP2NHLDtWRWg'
    b'GZFnkyWB/SEjMh3WYCc56/uv3sUrh1KgFS6lG7RTgjeETOQZTp84JpHJFhma/HbYtVAkZsVjyaSjZpTJ1AwmXA0tykZCFUvu'
    b'QY/H11qApzTD2Jx2gx/EWWbcMxDG6O58quUzdThQ8bfjxHPj+ypvLWKsvc+X2dLsUcsZ/zfxvnpMk60TUIk93tK7Thz1uHQn'
    b'XrZc9TNPIJtR1En6r1t5lojAL52xbe2ghMGS5CfTxD3XiUDKl1uyT3jNYn8/NPB7dcobHH0b0dezMN+NKw6XNb8BFt+q3v58'
    b'7U5eZiN6LV/sGhNhC92HuGwQI0D11PFIEP5sJrwg03qewC7zKt0haKjFLeGnDJD2iD6SKaLwytvUHAWZrh7syjOQVTUDSz5S'
    b'/QEWehy8sOYlUPSdJ88dUrPEg2k/GNJM7sFEmNaiAfh8NnjJm6ysnxfIHle+YZpBkumaxh6Pl/R8qzT2Ot3Kaqc4p3sgQGsd'
    b'14sS9IAcAaueusT7koivSYekPWlvTE54PSm9fXMSyPUhs3gHB5cH1D2EpeSuqsvDhlr5S3AdGcIuCy0UoIZxE3PGCt+jLUI+'
    b'x7jhJsvELHmtoovikw9ZGKZv3j/RqsURUQ58WKEAycZdlI6xMp+5/EnGemFEhC2HNwComPRAlhIeR53RkmaT/Jgsmyx+uvy0'
    b'xiBN+lUwu7iR/Soj74rQweBkcQWdI64UhoeobH8w1qY4j1AxFqJpkfhOhlblwtFCHq5BYI23pTuzDbOl6ca09UsScK8qIPYe'
    b'4B6SyAa6fdIRfNxXRIA6L4hD1BJCsY6jVnb3LvzR5UJu2lsWo5uaj0o1gi22VgUyZrW+I7KPUhQ2LaubDmZpDjayWRvT2J2x'
    b'RvlKsTMYrFuXtWl/tco9lmEA2IoZrUjaUIYVZToajY1XebJP9FXeAkDLr94YAexWjhQfnuPByuFrOCUIj7bCJCjB9xy+TSbL'
    b'tSWiOdppakJZy8kNoOtakEPOqmn3GkY+OtlXW4bAI7v8WXJLnx4SbUPUGLrVspN7fkcsvyPaPVHctm9urq94w6znZxCVvJ9g'
    b'50PGz/jByhzC759ykq+R7ZNvd9v8bNvtYM31bdwTEui9l14epTUU2uyHKQ4mDshoLYWHlgNdZe4+L/NsZv51Wolur9xYFLXq'
    b'Jc4QDIKT5E8KBS9qr7ufd8XZBGwxJ20gg4efu/q7ljjxwrGDjx+A1mbCkvtIGMI97mcguBBjpG+byztxSMUzqIGj584OiYUc'
    b'T+B0YP/TYzvC4wqSm1zXkAQz/ypNRazVfsSKXWirBTwe+PW6o5sKvCdvpqSctnnGvRVOqKTi722zi7dPJ03halXSI7+kvGhz'
    b'p7HsxOxjxKapxX7kbQL4BcaXv2vkcpeIG8jZ86UIqJgTFzqSCX/daK1NBZXvMnub3UtNA2wck2RenBGSwvw1ysMb9V3RUt1I'
    b'Q8TuJwek6+Ka9pCdFgGBLf24f0meYLL+vKR9ML+sURN1EGYFbGTkBvHBEUzEqAkLidPEBD5CAJGt1q0Dfpn9Ex+hzNcXMHyz'
    b'5jXp8vZnPLJyWdugvn3S06xg0v/DmEcdBDfLr3GQCrdhOo1moVineyDTfN5oEuu/6QGjUznyW0zhVmnqMyFkfYqWaz6zVRh2'
    b'bUB2MaTvUUpHsRbQAsWVoJ4Fcvalr88pSN8PdOJP97sN6U21GF57AaxyzRFMtI7TJPz93q7RygMgDDMl95bWQVonxsEyA7LO'
    b'6re22zk7UQRlIm8BebDR9m9vOgRtpjJ+J8m1+YDNRY5+3t/8EVr9bvxqHT3y2lUn6jfbqM5I8QrhGKeyASP+sWE7aQTcyHUa'
    b'WxRaRs4JK5febb0LuoHPGuvS05rpORzXWg1McSpHogRDMZc3I4Uhrd7iNWv1GPTc68JAZoTBlyAscB3viJHliLGLKO4lCAmN'
    b'ZxLnDEfVUO0O27RzkF+TkigwsL+7RaLq3TVy0puJa2txNMLZa/hKvPq9Rs6ZrO/XacZdp3h7oH1ptdTxLOQh6DI6bE5+5CYG'
    b'YTZKAXfwgJFINNTJBhOD8uQCTqwaopHPPCxQHPAj3vZ5CP3qW9EyY+Ad8jh6X2dwFMnd1vij25LmikRRzkKq2xVSxWyMXhfc'
    b'gevnnVL7K+5W6LiWDJxPogWZLspbJm0Wm/nZyZJ7c6WNjGTO7+CILTD1MPmI8kTFM1jYIi445a6KlUw3eNU6JeJoEVJF8u3C'
    b'aXoqzlYY7v1dP+/tTXwME1RXAqrLNjfxzBTYuABpZ7gPp4Gs3dMNcMM7rl6inzjgSc2O1bAV5AMtvMNkkto9FolX+RRBnfc+'
    b'a0HEkBXmYIUhqbze6jWKAbqj+gPl6EiKHWQAx52GPb5OUslWQdx7iLRvP7soPOndH6FCPULR6apsLmdU+lTve51B5Hk5pEEv'
    b'aQG9oYRP902iesfwHcx40FHn3l2436sqrEfxSPYa0sA3FikAT+1EJATtzI1HmbTBUQqr+oEXQG8hGQzU82MxY9XjG3bHFcu1'
    b'nhJWeKERIy03krOAij2ufCOvJ6q/+Wajcoa3wR77kv81e8Ke8XdZ3cxI30lYESkv6jpVZd7tFaey/dmjkA10Mae0ZsvbYs4F'
    b'slzKHeA0XBsEVIiNtnyW54WuEV0vo//h0KBJyIXUKoQuubQNKIB6d2MKnuCx/yNLrO/owoPDFBgK8gNhq28a4UjQlJutrpvP'
    b'BwzSIbBw6XqG+GEAhTT2bDfeimFyrOSakv+87t60hpwqn8MYb8T6BcHjGewQBES4y6ZNyk2DfaOMYx3fSVQ+rO3/5AR38FVF'
    b'XeBbY0nzSEohVVRtXkjRkbFGBvM+3a3kjn1tjbvmpkQOB4sZytl7T/5aqx8GWwwj4Ch+abJEv3eCGAxGz/AdI22gJ9F7QDtB'
    b'G8+MWewuK902rRfNw99Ul70DXBp8bFPvAG8IvmZg5mcKiLTa5L8paZ4IJcmV1fJ0Hht+anNsq1Ey4Gj7Kgn/zQoJPiyB00Ig'
    b'iTwNXLeu+H1M4uxVWudPuRBiSwLKTDGrC9G984YjZerPE90bppbWDaFCghhxzVDK3Mv7xMCRIk8440TtIDpJWG8vkc4+hhrv'
    b'RcJ+u2eD6Fyejd6zYytwQhyxomaCvNeKOUy6eJOeNAGe0Zl5uL6ACGxE2Nhv/z8DnVSVx19HZjQKpct1S9JRtob/iqgZ6nU3'
    b'XtTQ2uhrkuxSpVqvBnp+3onUXgacdfksuYJZqCpGiml7JWRpy+lM+p9OMKy6rnt0qvkkbm52ZlG/PWPCZvOunfFacjHsbgJt'
    b'/VHl/Gi75pvMK2nz3G4e7NTxoM/JTaoOPKEmsyT+ikeW+6t2fJP2ohxKMPibbIEZLp8o5v/jPQA5mQlqsI6pL0XDAxCCSCDP'
    b'963D6hYJL9CJV3eYL1SfNB74h9qbs1h+X4D/Ftm7qmodmYzxhVg35ViI3oEMXf44zrItLxeOi5ldf5CfzdiS5PLSft7YzI2F'
    b'7jgz/Pn/mCz47OLu9Zb7sSRuN44/iiXkVrWZKnGZ8PEXbUcaUBRrbFLinJDJrKUNGKyi+b5zwxSN5UB8TSVQ7ngcx9p8MqjN'
    b'c0fx2cGT5mDEoxGAgl9KhdpvqeE8g4m4xLN5pv/DS8uI1j+Z7/ry89IgQde+3wcdp8eq+ljXEIlVjqdO53Fk3xJxiP8+pWeX'
    b'D6V6dcq+UsM62oB6Hrv2dn9uNjSiJG2Owrjf3o4vHENr0V2uTPuDjyjPAOfoRlIki4RUrQfJkEzsSHpIlbPX1ZM+rfjzOtoI'
    b'Cfh8ojT21kvINJ5/l+i4WDkDBp/yGbRNt67jFgHOjkGqPXVauUwEm86Xq707hUIka3tgyTK+xArMxlRCJUJK2UdNd0Lfjc8c'
    b'885uKR4qJW6z37Hd3oKCHOMAqQDsc1On7ew2tzbJjmZeAfZprmMGUgTUhWd5MGXJBjKD7I/UXyR4DO8k3IisWWO5q2wuZGx2'
    b'DU5+UCahNpA0T9/1HQdGeHq578CB6CE/CUebQAYt69UyjAYndA26pezq1cVdJbq+9QwX86NsOdVJvn8tDEg3xTo0VN/sODZf'
    b'iU+c+w4q1bTcHfp4gaKrRN+Zc+WY8Ks1Q2or3s2tPf1DK8FhF9kTWnxomfPLAAAAaQKA2p901X4AAaqPBpayiAYAAABZEEUE'
    b'FBc7MAMAAAAABFla',
    validate=True,
)))

class KitError(Exception):
    pass

class UnknownPackageIdentity(KitError):
    pass

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def digest_file(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            value.update(chunk)
    return value.hexdigest()

def fail(message: str) -> None:
    raise KitError(message)

def safe_relative(raw: str) -> PurePosixPath:
    if not raw or "\\" in raw or "\x00" in raw:
        fail("組合包路徑無效。")
    relative = PurePosixPath(raw)
    if relative.is_absolute() or relative.as_posix() != raw or not relative.parts or any(part in ("", ".", "..") for part in relative.parts):
        fail("組合包路徑超出允許範圍。")
    if any(part[-1:] in (".", " ") or any(character in part for character in '<>:"|?*') for part in relative.parts):
        fail("組合包包含 Windows 不支援的檔名。")
    if any(re.fullmatch(r"(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?", part, re.IGNORECASE) for part in relative.parts):
        fail("組合包包含 Windows 保留檔名。")
    return relative

def checked_root(value: Path) -> Path:
    try:
        root = value.resolve(strict=True)
    except OSError as error:
        fail(f"安裝目錄無法讀取：{error}")
    if not root.is_dir():
        fail("請選擇有效的安裝資料夾。")
    return root

def stage_path(value: Path) -> Path:
    """Transactions can exceed MAX_PATH even when installed files do not."""
    text = str(value.absolute())
    if os.name == "nt" and not text.startswith("\\\\?\\"):
        return Path("\\\\?\\UNC\\" + text[2:] if text.startswith("\\\\") else "\\\\?\\" + text)
    return value

def assert_safe(root: Path, relative: str | PurePosixPath, *, allow_missing: bool = False) -> Path:
    relative = safe_relative(str(relative))
    root = root.resolve()
    candidate = root.joinpath(*relative.parts)
    # Resolving the whole path first would follow links before we can reject them.
    current = root
    for part in relative.parts:
        current = current / part
        try:
            info = current.lstat()
        except FileNotFoundError:
            if allow_missing:
                break
            continue
        if stat.S_ISLNK(info.st_mode) or _is_reparse_point(current, info):
            fail(f"管理路徑含有 symbolic link 或 junction：{relative.as_posix()}")
    try:
        candidate.resolve(strict=False).relative_to(root)
    except (OSError, ValueError):
        fail("管理路徑超出 Group 工作目錄。")
    return candidate

def _is_reparse_point(path: Path, info: os.stat_result) -> bool:
    if os.name != "nt":
        return False
    attributes = getattr(info, "st_file_attributes", 0)
    return bool(attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))

def assert_regular_file(path: Path, max_bytes: int) -> None:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or _is_reparse_point(path, info) or info.st_size > max_bytes:
        fail(f"檔案不是安全的一般檔案，或超過容量限制：{path.name}")

def read_regular(path: Path, max_bytes: int = 12 * 1024 * 1024) -> bytes:
    assert_regular_file(path, max_bytes)
    return path.read_bytes()

def hash_tree(root: Path, path: Path) -> dict[str, str]:
    if not path.exists():
        fail(f"安裝的資料夾不存在：{path.name}")
    if not path.is_dir() or path.is_symlink() or _is_reparse_point(path, path.lstat()):
        fail(f"安裝路徑不是安全的一般資料夾：{path.name}")
    result: dict[str, str] = {}
    count = 0
    for current, dirs, files in os.walk(path, followlinks=False):
        base = Path(current)
        for name in list(dirs):
            child = base / name
            info = child.lstat()
            if stat.S_ISLNK(info.st_mode) or _is_reparse_point(child, info):
                fail("已安裝 Skill 含有 symbolic link 或 junction。")
        for name in files:
            child = base / name
            info = child.lstat()
            if not stat.S_ISREG(info.st_mode) or _is_reparse_point(child, info):
                fail("已安裝 Skill 含有 symbolic link 或特殊檔案。")
            count += 1
            if count > COUNT_LIMIT or info.st_size > FILE_LIMIT:
                fail("已安裝 Skill 超過檔案數或單檔容量限制。")
            result[child.relative_to(path).as_posix()] = digest_file(child)
    return dict(sorted(result.items()))

def managed_block(text: str) -> str | None:
    if text.count(BEGIN) != 1 or text.count(END) != 1:
        if BEGIN in text or END in text:
            fail("AGENTS.md 包含不完整或重複的 GitLab Workspace managed block。")
        return None
    start = text.index(BEGIN) + len(BEGIN)
    end = text.index(END)
    if end < start:
        fail("AGENTS.md 的 GitLab Workspace managed block 順序無效。")
    body = text[start:end]
    if body.startswith("\r\n"):
        body = body[2:]
    elif body.startswith("\n"):
        body = body[1:]
    if body.endswith("\r\n"):
        body = body[:-2]
    elif body.endswith("\n"):
        body = body[:-1]
    return body

def trusted_package(raw: dict[str, Any]) -> dict[str, Any]:
    """Match provenance, profile and Skills against one frozen package version."""
    if (not isinstance(raw, dict) or not isinstance(raw.get("files"), dict)
            or any(not isinstance(p, str) for p in raw["files"])):
        fail("Installed package metadata is invalid.")
    upstream = {key: {k: v for k, v in value.items() if k != "root"} for key, value in UPSTREAM.items()}
    overlays = raw.get("overlays")
    if not isinstance(overlays, dict):
        fail("Installed overlay metadata is missing.")
    observed = {key: digest(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                      separators=(",", ":")).encode("utf-8")) for key, value in overlays.items()}
    selected = None
    profile_name = raw.get("profile", "group")
    if profile_name not in ("group", "repository"):
        fail("Unknown installed workflow profile.")
    profile = PROFILE_MANIFESTS.get(profile_name, {})
    if raw.get("version") == VERSION:
        mode = raw.get("bmadMode")
        if mode not in ("bundled", "external") or raw.get("local_update") is not None:
            fail("Current install record has no valid BMAD mode.")
        variant = profile if mode == "bundled" else profile["variants"]["external"]
        expected_upstream = upstream if mode == "bundled" else {key: value for key, value in upstream.items() if key != "bmad-method"}
        expected_overlays = {key: digest(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                                   separators=(",", ":")).encode("utf-8"))
                             for key, value in variant["overlays"].items()}
        overlays_valid = observed == expected_overlays
        if (raw.get("payloadSha256") == variant["payloadSha256"] and raw.get("upstream") == expected_upstream
                and overlays_valid):
            selected = {
                "files": {p: h for p, h in variant["files"].items()
                          if p.startswith(".agents/skills/") and not p.startswith(".agents/skills/codebase-wiki/")},
                "profileHashes": variant["profileHashes"], "skills": variant["skills"],
                "capabilities": variant["capabilities"], "agentBlockSha256": variant["agentBlockSha256"],
                "bmadFiles": dict(profile.get("bmadFiles", {})) if mode == "bundled" else {},
                "bmadMode": mode,
            }
    # Development builds can share a version while having separately frozen
    # payloads. Only an exact reviewed predecessor may bridge those identities.
    if selected is None:
        for package in TRUSTED_PREDECESSORS["packages"]:
            if package.get("profile", "group") != profile_name:
                continue
            if all(raw.get(key) == package.get(key) for key in ("version", "payloadSha256", "upstream", "overlays")):
                selected = dict(package)
                update = raw.get("local_update")
                if update is not None:
                    selected = None
                    for reviewed in TRUSTED_PREDECESSORS["local_updates"]:
                        if (isinstance(update, dict) and update.get("schema") == "workflow-overlay-install/v1"
                                and update.get("upstream_payload_sha256") == package["payloadSha256"]
                                and all(update.get(key) == reviewed.get(key) for key in
                                        ("version", "payload_sha256", "files", "baseline_manifest_sha256"))):
                            selected = {**package, "files": {".agents/skills/" + p: h for p, h in reviewed["files"].items()}}
                            break
                    if selected is None:
                        fail("Installed package is not a reviewed predecessor.")
                break
    if selected is None:
        if raw.get("version") == VERSION:
            raise UnknownPackageIdentity("Installed current profile identity differs from its reviewed BMAD mode.")
        raise UnknownPackageIdentity("Installed package is not a reviewed predecessor.")
    actual = {p: h for p, h in raw.get("files", {}).items()
              if p.startswith(".agents/skills/") and not p.startswith(".agents/skills/codebase-wiki/")}
    if actual != selected["files"]:
        fail("Installed Skill hashes differ from the reviewed package.")
    if selected.get("bmadMode") == "bundled":
        if bmad_files(raw) != legacy_bmad_identity(raw, selected):
            fail("Installed bundled BMAD runtime identity differs from the reviewed package.")
    elif selected.get("bmadMode") == "external":
        if bmad_files(raw):
            fail("External BMAD mode cannot claim ownership of BMAD runtime files.")
    elif bmad_files(raw) != legacy_bmad_identity(raw, selected):
        fail("Installed legacy BMAD marker identity differs from the reviewed package")
    return selected

def bmad_files(raw: dict[str, Any] | None) -> dict[str, str]:
    return {p: h for p, h in (raw or {}).get('files', {}).items() if p.startswith('_bmad/')}

WIKI_INSTALLED_VERSION_SHA256 = 'ceb9b2c03afb769df3b1e518520c4e1798e9a3313a1c5ffffcb054fef5d6d6fb'

def bmad_skill_name(value: str) -> bool:
    name = value.casefold()
    return name == "bmad" or name.startswith(("bmad-", "bmod-"))

def external_bmad_path(value: str) -> bool:
    """Return whether a path belongs to BMAD runtime or an installed BMAD Skill."""
    parts = str(value).replace('\\', '/').casefold().split('/')
    if parts[0] == '_bmad':
        return True
    return len(parts) >= 3 and parts[1] == 'skills' and bmad_skill_name(parts[2])

def bmad_output_path(value: str) -> bool:
    parts = str(value).replace('\\', '/').casefold().split('/')
    return parts[0] == "_bmad-output"

def reject_bmad_operations(operations: list[dict[str, Any]]) -> None:
    if any(isinstance(operation, dict) and (external_bmad_path(operation.get('path', ''))
           or bmad_output_path(operation.get('path', '')))
           for operation in operations):
        fail('This legacy transaction contains BMAD operations. Preserve its journal and use its original installer to resolve it before updating the kit.')

def legacy_bmad_identity(raw: dict[str, Any], reviewed: dict[str, Any]) -> dict[str, str]:
    """Authenticate historical marker bytes without inspecting external BMAD files."""
    expected = dict(reviewed.get('bmadFiles', {}))
    if not expected:
        return expected
    installed_root = raw.get('installedRoot')
    if not isinstance(installed_root, str) or not Path(installed_root).is_absolute():
        fail('Installed legacy BMAD root identity is missing')
    text = reviewed.get('bmadConfigTemplate', BMAD_CONFIG_TEMPLATE)
    manifest_template = reviewed.get('bmadFilesManifestTemplate', BMAD_FILES_MANIFEST_TEMPLATE)
    if manifest_template is None:
        config = configured_bmad_config(text, Path(installed_root).name, raw.get("profile", "group"))
        expected["_bmad/config.toml"] = digest(config)
        return expected
    start = text.index('[core]') + len('[core]')
    end = text.find('\n[', start)
    end = len(text) if end < 0 else end
    block = re.sub(r'(?m)^project_name\s*=.*$', lambda _: 'project_name = ' + json.dumps(Path(installed_root).name, ensure_ascii=False), text[start:end])
    config = (text[:start] + block + text[end:]).encode('utf-8')
    reader = csv.DictReader(io.StringIO(manifest_template))
    rows = list(reader)
    for row in rows:
        if row['path'] == 'config.toml':
            row['hash'] = digest(config)
    output = io.StringIO(newline='')
    writer = csv.DictWriter(output, fieldnames=reader.fieldnames, lineterminator='\n')
    writer.writeheader()
    writer.writerows(rows)
    expected.update({'_bmad/config.toml': digest(config), '_bmad/_config/files-manifest.csv': digest(output.getvalue().encode('utf-8'))})
    return expected

def verify_installed(root: Path, raw: dict[str, Any]) -> dict[str, Any]:
    if (not isinstance(raw, dict) or raw.get("schema") != "gitlab-workspace-kit-installed/v1" or raw.get("package") != PACKAGE
            or raw.get("workspaceContract") not in (1, WORKSPACE_CONTRACT)):
        fail("Group 組合包安裝紀錄契約無效。")
    version = raw.get("version")
    source = raw.get("source")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version) or source not in ("gitea", "github", "bundled"):
        fail("Group 組合包安裝紀錄版本或來源無效。")
    upstream = raw.get("upstream")
    if not isinstance(upstream, dict) or not upstream or any(
            not isinstance(item, dict) or not isinstance(item.get("version"), str) or not item["version"]
            for item in upstream.values()):
        fail("Installed upstream manifest is missing or invalid.")
    overlays = raw.get("overlays")
    if not isinstance(overlays, dict) or any(not isinstance(overlay, dict) for overlay in overlays.values()):
        fail("Installed overlay manifest is missing or invalid.")
    if raw.get("workspaceContract") == WORKSPACE_CONTRACT:
        if not isinstance(raw.get("payloadSha256"), str) or not re.fullmatch(r"[a-f0-9]{64}", raw["payloadSha256"]):
            fail("Installed final payload digest is invalid.")
    files = raw.get("files")
    if not isinstance(files, dict) or not files or any(not isinstance(p, str) for p in files):
        fail("Group 組合包缺少安裝檔案摘要。")
    managed_files = {}
    for relative, expected_digest in files.items():
        if bmad_output_path(relative):
            if raw.get("bmadMode") is None:
                continue  # Historical packages could record BMAD outputs as CLI-owned files.
            fail("Current WorkflowKit manifests cannot claim BMAD output ownership.")
        if external_bmad_path(relative) and raw.get("bmadMode") != "bundled":
            continue
        safe = safe_relative(relative)
        if not isinstance(expected_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
            fail("Group 組合包安裝摘要格式無效。")
        managed_files[safe] = expected_digest
    try:
        trusted = trusted_package(raw)
    except UnknownPackageIdentity:
        # Distinguish an unfrozen package from invalid paths before suggesting another verifier.
        for relative in managed_files:
            assert_regular_file(assert_safe(root, relative), FILE_LIMIT)
        raise
    wiki_prefix = ".agents/skills/codebase-wiki/"
    # Reviewed same-version predecessors can have different Wiki bytes. Match
    # the provenance selected above instead of inferring identity from version.
    if "wikiFiles" in trusted or raw.get("version") != VERSION:
        wiki_expected = dict(trusted.get("wikiFiles", {}))
        if not isinstance(wiki_expected, dict) or not wiki_expected:
            fail("Reviewed predecessor Wiki fingerprints are missing.")
        if raw.get("profile", "group") == "group" and trusted.get("wikiInstalledVersionSha256"):
            wiki_expected[wiki_prefix + "VERSION"] = trusted["wikiInstalledVersionSha256"]
    else:
        wiki_expected = {p: h for p, h in PROFILE_MANIFESTS["repository"]["files"].items() if p.startswith(wiki_prefix)}
        if raw.get("profile", "group") == "group":
            wiki_expected[wiki_prefix + "VERSION"] = WIKI_INSTALLED_VERSION_SHA256
            overlay = raw["overlays"].get("codebase-wiki", {"added": {}, "replaced": {}})
            wiki_expected.update(overlay["added"])
            wiki_expected.update({p: value["overlay_sha256"] for p, value in overlay["replaced"].items()})
    wiki_actual = {p: h for p, h in raw["files"].items() if p.startswith(wiki_prefix) and p != wiki_prefix + "install-state.json"}
    if wiki_actual != wiki_expected:
        fail("Installed Wiki hashes differ from the verified profile.")
    expected_capabilities = installed_capabilities(raw)
    if raw.get("capabilities") is not None and raw["capabilities"] != expected_capabilities:
        fail("Installed capabilities differ from the verified profile.")
    for name, expected_hash in trusted["profileHashes"].items():
        if raw["files"].get(".agents/gitlab-workspace-kit/" + name) != expected_hash:
            fail("Installed Group profile differs from the reviewed package.")
    extension_expected = trusted.get("extensionFiles", KIT_EXTENSION_FILES if "wikiFiles" not in trusted else {})
    actual_extensions = {p: h for p, h in raw["files"].items()
                         if p in (".agents/gitlab-workspace-kit/run.py", ".agents/gitlab-workspace-kit/review_launch.py",
                                  ".agents/gitlab-workspace-kit/runner-capabilities.json")
                         or p.startswith((".agents/gitlab-workspace-kit/scripts/", ".agents/gitlab-workspace-kit/references/"))}
    if actual_extensions != extension_expected:
        fail("Installed kit extensions differ from the reviewed package.")
    # Authenticate complete managed helper directories before replacing the kit,
    # including helpers retired by this update. Preserve unknown local additions.
    scripts_prefix = ".agents/gitlab-workspace-kit/scripts/"
    helper_directories = {scripts_prefix + name[len(scripts_prefix):].split("/", 1)[0]
                          for name in extension_expected
                          if name.startswith(scripts_prefix) and "/" in name[len(scripts_prefix):]}
    for directory in sorted(helper_directories):
        prefix = directory + "/"
        expected = {name[len(prefix):]: value for name, value in extension_expected.items() if name.startswith(prefix)}
        if hash_tree(root, assert_safe(root, directory)) != expected:
            fail("Installed managed helper contains modified or unowned files; preserving it for repair.")
    for relative, expected_digest in managed_files.items():
        path = assert_safe(root, relative)
        if path.is_dir():
            fail(f"套件管理檔案不應是資料夾：{relative}")
        if digest(read_regular(path, FILE_LIMIT)) != expected_digest:
            fail(f"已安裝的組合包檔案有本機修改，請先保存並檢查：{relative}")
    if raw.get("bmadMode") == "bundled":
        for skill_name in (name for name in raw.get("skills", []) if bmad_skill_name(name)):
            prefix = f".agents/skills/{skill_name}/"
            expected_tree = {name[len(prefix):]: value for name, value in raw["files"].items() if name.startswith(prefix)}
            actual_tree = hash_tree(root, assert_safe(root, prefix[:-1]))
            if not expected_tree or actual_tree != expected_tree:
                fail(f"Bundled BMAD Skill contains modified or unowned files; preserving it: {skill_name}")
    expected_skills = raw.get("skills")
    if expected_skills != trusted["skills"]:
        fail("Group 組合包安裝記錄的 Skills 與受信任版本不一致。")
    if raw.get("agentBlockSha256") != trusted["agentBlockSha256"]:
        fail("Installed Group instructions differ from the reviewed package.")
    agent_path = assert_safe(root, "AGENTS.md", allow_missing=True)
    if agent_path.exists():
        body = managed_block(read_regular(agent_path, FILE_LIMIT).decode("utf-8"))
        if body is None or digest(body.encode("utf-8")) != raw.get("agentBlockSha256"):
            fail("AGENTS.md 的組合包管理區塊已變更，請先保存並檢查。")
    else:
        fail("Group 組合包的 AGENTS.md 管理區塊遺失。")
    wiki_state = assert_safe(root, ".agents/skills/codebase-wiki/install-state.json")
    if digest(read_regular(wiki_state)) != raw.get("wikiInstallStateSha256"):
        fail("Codebase LLM Wiki 官方安裝記錄已變更，請先檢查。")
    _verify_native_wiki_state(root, wiki_state)
    return raw

def wiki_config_baseline(root: Path) -> dict[str, bytes | None]:
    result = {}
    for relative in WIKI_CONFIG_FILES:
        path = assert_safe(root, relative, allow_missing=True)
        result[relative] = read_regular(path, FILE_LIMIT) if path.exists() else None
    return result

def _wiki_hooks(raw: bytes) -> dict[str, Any]:
    value = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(value, dict) or not isinstance(value.get("hooks", {}), dict):
        raise ValueError("Codex Hooks must be an object with an event map.")
    value.setdefault("hooks", {})
    if any(not isinstance(groups, list) or any(not isinstance(group, dict) for group in groups)
           for groups in value["hooks"].values()):
        raise ValueError("Codex Hook events must contain handler groups.")
    return value

def verify_wiki_config(relative: str, raw: bytes | None) -> bool:
    reference = WIKI_CONFIG_FILES.get(relative, "").encode("utf-8")
    if raw is None or not reference:
        return False
    try:
        if relative.endswith(".toml"):
            expected = tomllib.loads(reference.decode("utf-8"))
            actual = tomllib.loads(raw.decode("utf-8-sig"))
            return all(isinstance(actual.get(table), dict) and type(actual[table].get(key)) is type(value)
                       and actual[table].get(key) == value
                       for table, values in expected.items() for key, value in values.items())
        expected = _wiki_hooks(reference)["hooks"]
        actual = _wiki_hooks(raw)["hooks"]
        return all(actual.get(event, []).count(group) == 1 for event, groups in expected.items() for group in groups)
    except (UnicodeError, ValueError, TypeError, AttributeError):
        return False

def _verify_native_wiki_state(root: Path, path: Path) -> None:
    try:
        state = json.loads(read_regular(path).decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("Codebase LLM Wiki 官方安裝記錄格式無效。")
    files = state.get("files") if isinstance(state, dict) else None
    if not isinstance(files, dict) or state.get("guard_mode") != "coexist" or state.get("surface") != "codex":
        fail("Codebase LLM Wiki 官方安裝記錄缺少 Codex coexist surface。")
    baseline = wiki_config_baseline(root)
    for relative, record in files.items():
        if not isinstance(record, dict) or not isinstance(record.get("sha256"), str):
            fail("Codebase LLM Wiki 官方安裝檔案清單無效。")
        if relative == "wiki" or relative.startswith("wiki/"):
            continue
        target = assert_safe(root, safe_relative(relative))
        if record.get("kind") == "managed_block" and relative == "AGENTS.md":
            content = read_regular(target, FILE_LIMIT).decode("utf-8")
            start = content.find(WIKI_BEGIN)
            end = content.find(WIKI_END)
            if start < 0 or end < start:
                fail("Codebase LLM Wiki AGENTS.md 管理區塊遺失。")
            body = content[start + len(WIKI_BEGIN):end]
            if body.startswith("\r\n"):
                body = body[2:]
            elif body.startswith("\n"):
                body = body[1:]
            actual = digest(body.encode("utf-8"))
        else:
            actual = digest(baseline[relative] or b"") if relative in baseline else digest(read_regular(target))
        if actual != record["sha256"].lower() and not (relative in baseline and
                verify_wiki_config(relative, baseline[relative])):
            fail(f"Codebase LLM Wiki 安裝檔案有本機修改，請先檢查：{relative}")

def legacy_paths(root: Path, *, include_installed: bool) -> list[str]:
    found = []
    for marker in LEGACY_MARKERS:
        path = assert_safe(root, marker, allow_missing=True)
        if path.exists():
            found.append(marker)
    skills = assert_safe(root, ".agents/skills", allow_missing=True)
    if skills.is_dir():
        for child in skills.iterdir():
            name = child.name.casefold()
            if name == "gitlab-workspace-kit":
                continue
            if name in ("codebase-wiki", "merge-reviewer", "release-reviewer"):
                if child.is_symlink() or _is_reparse_point(child, child.lstat()):
                    found.append(child.relative_to(root).as_posix())
                elif include_installed:
                    found.append(child.relative_to(root).as_posix())
    agents = assert_safe(root, "AGENTS.md", allow_missing=True)
    if agents.exists() and include_installed:
        text = read_regular(agents, FILE_LIMIT).decode("utf-8", errors="replace")
        if WIKI_BEGIN in text:
            found.append("AGENTS.md: codebase-wiki:managed block")
    return sorted(set(found))

def configured_bmad_config(config: str, project_name: str, profile: str | None) -> bytes:
    start = config.index("[core]") + len("[core]")
    end = config.find("\n[", start)
    end = len(config) if end < 0 else end
    block, count = re.subn(r"(?m)^project_name\s*=.*$",
                           lambda _: "project_name = " + json.dumps(project_name, ensure_ascii=False), config[start:end])
    if count != 1:
        fail("Pinned BMAD config must have one core.project_name setting.")
    updated = config[:start] + block + config[end:]
    if profile is not None:
        topology = "polyrepo" if profile == "group" else "monorepo"
        updated, count = re.subn(r"(?m)^repo_topology\s*=.*$", f'repo_topology = "{topology}"', updated)
        if count != 1 or tomllib.loads(updated).get("modules", {}).get("method", {}).get("repo_topology") != topology:
            fail("BMAD repository topology could not be configured for this installation profile.")
    if tomllib.loads(updated).get("core", {}).get("project_name") != project_name:
        fail("BMAD project name could not be configured for this installation root.")
    return updated.encode("utf-8")

def _verified_installed_marker(root: Path) -> tuple[dict[str, Any], str] | None:
    marker = assert_safe(root, MARKER, allow_missing=True)
    if not marker.exists():
        return None
    try:
        content = read_regular(marker)
        raw = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("已安裝組合包紀錄無法讀取。")
    verify_installed(root, raw)
    return raw, digest(content)

def installed_capabilities(raw: dict[str, Any]) -> list[str]:
    profile = raw.get("profile", "group")
    reviewed = trusted_package(raw)
    if reviewed and "capabilities" in reviewed:
        return list(reviewed["capabilities"])
    if raw.get("version") == VERSION and raw.get("payloadSha256") == PROFILE_MANIFESTS[profile]["payloadSha256"]:
        return PROFILE_MANIFESTS[profile]["capabilities"]
    capabilities = [c for c in PROFILE_MANIFESTS[profile]["capabilities"] if c != "functional-exploration"]
    if "release-reviewer" not in raw.get("skills", []):
        capabilities.remove("release-review")
    if "bmad-method" not in raw.get("upstream", {}):
        capabilities = [capability for capability in capabilities if capability != "bmad-workflow"]
    return capabilities

def inspect_status(root_value: Path, expected_version: str) -> dict[str, Any]:
    root = checked_root(root_value)
    try:
        # Status is strictly read-only: a crashed or concurrent transaction is
        # resolved only by an explicit installer operation under its lock.
        stage_parent = assert_safe(root, ".gitlab-workspace/tool-installs", allow_missing=True)
        if stage_parent.exists():
            if not stage_parent.is_dir():
                fail("套件安裝暫存路徑不是資料夾。")
            for stage in sorted(stage_parent.iterdir(), key=lambda item: item.name):
                if not stage.name.startswith("kit-"):
                    continue
                stage = stage_path(stage)
                if stage.is_symlink() or _is_reparse_point(stage, stage.lstat()) or not stage.is_dir() or not re.fullmatch(r"kit-[0-9a-f]{32}", stage.name):
                    fail("找到不安全的套件安裝暫存路徑；請人工檢查。")
                owner = json.loads(read_regular(assert_safe(stage, "owner.json")).decode("utf-8"))
                if owner != {"package": PACKAGE, "group_root": str(root)}:
                    fail("Transaction owner differs; preserving it.")
                journal_path = assert_safe(stage, "transaction.json", allow_missing=True)
                if not journal_path.exists():
                    fail("發現未完成的套件交易；請執行安裝或修復以處理。")
                journal = json.loads(read_regular(journal_path).decode("utf-8"))
                if journal.get("phase") != "committed":
                    installed = journal.get("installed_manifest", {})
                    if installed.get("bmadMode") != "bundled":
                        reject_bmad_operations(journal.get("operations", []))
                if (journal.get("schema") != "gitlab-workspace-kit-transaction/v1" or journal.get("group_root") != str(root)
                        or journal.get("id") != stage.name or journal.get("phase") != "committed"):
                    fail("發現未完成或無法確認的套件交易；請執行安裝或修復以處理。")
        verified = _verified_installed_marker(root)
        if verified:
            raw, marker_sha = verified
            profile = raw.get("profile", "group")
            metadata = {"version": raw["version"], "source": raw["source"], "profile": profile,
                        "workspaceContract": raw.get("workspaceContract"), "installerApi": 1,
                        "statusContract": 1, "integrity": "verified", "installedManifestSha256": marker_sha,
                        "upstreamVersions": {name: item["version"] for name, item in raw["upstream"].items()},
                        "capabilities": installed_capabilities(raw)}
            if raw.get("bmadMode") in ("bundled", "external"):
                metadata["bmadMode"] = raw["bmadMode"]
            profile_manifest = PROFILE_MANIFESTS[profile]
            expected_profile = (profile_manifest["variants"]["external"]
                                if raw.get("bmadMode") == "external" else profile_manifest)
            status = "installed" if (raw["version"] == expected_version and
                raw.get("payloadSha256") == expected_profile["payloadSha256"] and
                raw.get("local_update") is None) else "update-available"
            return {"ok": True, "status": status, **metadata}
        old = legacy_paths(root, include_installed=True)
        if old:
            return {"ok": True, "status": "needs-cleanup", "message": "請依組合包 cleanup 文件人工移除舊工具，保留 Wiki 與工作紀錄。", "legacyPaths": old[:24], "statusContract": 1, "integrity": "unknown"}
        return {"ok": True, "status": "missing", "statusContract": 1, "integrity": "missing"}
    except UnknownPackageIdentity as error:
        return {"ok": True, "status": "error", "statusContract": 1, "integrity": "unverified",
                "errorCode": "unknown-package-identity", "message": str(error)}
    except (KitError, OSError, ValueError, TypeError, KeyError) as error:
        return {"ok": True, "status": "error", "statusContract": 1, "integrity": "unverified", "message": str(error) or "組合包安裝記錄無法驗證。"}

def inspect_cached_status(root_value, expected_version, installer, size, sha256):
    try:
        if not installer.is_absolute() or not 0 < size <= 16 * 1024 * 1024 or not re.fullmatch(r"[a-f0-9]{64}", sha256):
            raise ValueError("快取的 WorkflowKit 檢查器資訊無效。")
        info = installer.lstat()
        if not stat.S_ISREG(info.st_mode) or _is_reparse_point(installer, info) or info.st_size != size:
            raise ValueError("快取的 WorkflowKit 檢查器檔案或大小不符。")
        with installer.open("rb") as stream:
            code = stream.read(size + 1)
        if len(code) != size or digest(code) != sha256:
            raise ValueError("快取的 WorkflowKit 檢查器摘要不符。")

        root = checked_root(root_value)
        scope = {"__name__": "workflowkit_cached_installer", "__file__": str(installer)}
        exec(compile(code, str(installer), "exec", dont_inherit=True), scope)
        inspect = scope.get("inspect_status")
        if scope.get("VERSION") != expected_version or not callable(inspect):
            raise ValueError("快取的 WorkflowKit 檢查器版本或唯讀入口不符。")

        marker = root / MARKER
        observed = set()
        read = scope.get("read_regular")
        if callable(read):
            def capture(file, *args, **kwargs):
                content = read(file, *args, **kwargs)
                if file == marker:
                    observed.add(digest(content))
                return content
            scope["read_regular"] = capture

        status = inspect(root, expected_version)
        if not isinstance(status, dict):
            raise ValueError("WorkflowKit 狀態回應無效。")
        if status.get("ok") is True and status.get("status") in ("installed", "update-available"):
            if status.get("statusContract") != 1 or status.get("integrity") != "verified":
                raise ValueError("快取的 WorkflowKit 檢查器未確認安裝驗證。")
            if "installedManifestSha256" not in status:
                if len(observed) != 1:
                    raise ValueError("無法確認舊版檢查器驗證的 WorkflowKit 安裝紀錄。")
                status = {**status, "installedManifestSha256": next(iter(observed))}
            else:
                marker_sha = status["installedManifestSha256"]
                if not isinstance(marker_sha, str) or not re.fullmatch(r"[a-f0-9]{64}", marker_sha) or (observed and observed != {marker_sha}):
                    raise ValueError("WorkflowKit 檢查器回傳的安裝紀錄摘要不符。")
        return status
    except (KitError, OSError, ValueError, TypeError, SyntaxError) as error:
        return {"ok": True, "status": "error", "statusContract": 1, "integrity": "unverified", "message": str(error)}


def run():
    parser = argparse.ArgumentParser(description="Verify WorkflowKit installations without modifying them")
    parser.add_argument("action", choices=("status",))
    parser.add_argument("group_root", type=Path)
    parser.add_argument("--expected-version", default=VERSION)
    parser.add_argument("--cached-installer", type=Path)
    parser.add_argument("--cached-installer-size", type=int)
    parser.add_argument("--cached-installer-sha256")
    args = parser.parse_args()
    cached = (args.cached_installer, args.cached_installer_size, args.cached_installer_sha256)
    if all(item is None for item in cached):
        status = inspect_status(args.group_root, args.expected_version)
    elif any(item is None for item in cached):
        parser.error("The cached installer requires its path, size and SHA-256.")
    else:
        status = inspect_cached_status(args.group_root, args.expected_version, *cached)
    print(json.dumps(status, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
