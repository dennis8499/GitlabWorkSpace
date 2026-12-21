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

VERSION = '3.0.0'

KIT_EXTENSION_FILES = {'.agents/gitlab-workspace-kit/references/bmad-entrypoints.json': 'da97342a19cd2cbd01b02dc6c653d6d8c8441fb1534835c08e6cb123d4863d0c',
 '.agents/gitlab-workspace-kit/references/bmad-execution.md': 'ea07f47bcefc8fbf20b0076c4c6dc627281fd7501a64184cb26c25a23cf4aabe',
 '.agents/gitlab-workspace-kit/references/review-launch.md': '885e4431d822e025573d1f5fa9a90eefa517ca03f74cc9257de3c517194646de',
 '.agents/gitlab-workspace-kit/references/reviewer-execution.md': '1a82b73e9bba984dda1f389461221397d45c556a4ef977b6253eac9530a71617',
 '.agents/gitlab-workspace-kit/references/workflow-group.md': '7581d754a8e6735716c48ec13ab61c4068ce81d56ee9b3a7d508457d2093aab0',
 '.agents/gitlab-workspace-kit/references/workflow-repository.md': '2a73d1487c3efbb78487d5874465361eabfe592dfb81430a45f9d00d24b15d80',
 '.agents/gitlab-workspace-kit/review_launch.py': 'bb481f5ce3ba6d113c0548081bd49acf752eba701ea1f789be96991173fe7afe',
 '.agents/gitlab-workspace-kit/run.py': '90e479f198f331cb007c96701656e188dc9f8a25a1bfaea73f5fc7bc4ba154c7',
 '.agents/gitlab-workspace-kit/runner-capabilities.json': 'cedfc674368eadc8ea81ea588fce9769c38af525c98dea0c4456da616a789134'}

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
    b'/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj5X9lj5JdAD2IiOdj/FO9w5FfraXWsox6xJNbeeJ6vY2zagshVRNo2SwYy3yTiZT8'
    b'hSwuGOKqW0uTJIL0cxLB8wyDkwXjKAgR1rz8rT94FTvstORJhVOEKPrGTJFKn2N3Mq/+MHNNDaMfc2neWgkKlr8pGoDFO7ie'
    b'9PV2endPlCYPNOFANRCN9Lhs62iSkHBdeanR6++bNYipfRGBCriK1pNw/6MGFcjnEEzVy4m30nEdbE1fjguJxx5Fa7lyE2kT'
    b'LC91+px3IsfA1Mkbbh+FKDmXJTAYwQrZIybs1eOru4q1B2mlYt3MO7MQzREclEjoIiAwkILTPFmy2/surpmcGKsmb+JSCZ++'
    b'tai00pcIuss5wD3DMSTeIGYD7sL5uFO4vkJ3KBGKXdPJrIA/+5Ji9OWIUl54BcBZTmFiSM+NUqLmvhcYDClX9CaIOgjSDcCz'
    b'T6UL5rY7JOA9fr/zufqOFGl27PpkkMQ5hDFLAm+HDh40n1oDIapmEWmmH9z8oZmnp44zAzOUufIq/rCMptn7oRLh3vA3jJK8'
    b'//HNTbt/I6pNFnKQxKwIWB7D0qE/huc88XBxLhDM3+d/4WPNDd1jVh/5KcyWrMagtMn4VVWmRPll705SWP2j/5AcVIqF+Kzm'
    b'l8D4xFEnsIcjup+MjFP3D6zC/Z4BEwH6L48743EeZoBLmJpAQYCqEWAlcJw3kEWWXOBwF0CpIGvPZVZXzch347hfHJ230Mix'
    b'6EVZ7puRv5iHx9Zf8gfwX2rpA5NSAisP0EEgA/+oySl1qFCc5berWkP7cFa2A35l94zUf8IRnD3NsPvXQkbFq/tNb/lxu1x7'
    b'D5vBDVIwVVu91LdM4UYHj1qYc4bulSqFThUldT4VIaJlPoVnaUZfV2pIrS67eRVKWHHkPJgdQrRxLXhLJBMvOht3vJDMpQnO'
    b'U2gn7QAoKKmRg01VCAJZF4Td5cxoSaA5xr4zUrEbtZJgsfiHSDq53M55o12r12Gs0V9BmKQSvuZaMiyWhhHSFuZoWxLgOzai'
    b'1WVh+HXH10nEvGAWuhrRSWXbzZrjHdsX1cuU4OOetgN86iEL4iSosO0OAkRQZOmjnUJX5YUVRARGdPvaCVTaiBX0z3oocXWc'
    b'G4wOG8efpEYRFx/X7Yxme7d9llPulAhtcdEtKbRnLhzl5zKcskH2Ozh1cPl1fQVJJSa1IHoKaSp7R2I8j3VIFLgm7qW30HTT'
    b'Vxdxi5uYvemd83TALHEZrJmGeurXWUpf1N0k/eRoOBhNn359TGjwRcbLgqaDILOqqoOUPlNpxqUEJI8+wF3O0MCL23/P8cxG'
    b'R1QKfny2P42j3milaicHAX46e6XZeFQS75eVnEKGGOnROb+VZ8npkxWETrSVAxJ0XjcDpVm2d93ktwvqNohwx773P8ssvQQV'
    b'dE9eUTUizFG36U//FfUbPbSvVHeJGi5mZZHz2jRAbjqP27Eb+tMbM9wsWnLqRmy9+DSWX2zBu/AI30WeLsoIVzx3nVaLg0cU'
    b'Vo3iQtnckLPplbBLCGtuGLAWdheachI+7Ab5s0w5vo/sB+GPG5pKMww9XOq7G+UZlh7vps1H/l7ae4ADP2IEu7s2aBwRQbhA'
    b'u5hJjZtKs1SygNfwQHmkUjDlLoIYbXDTtfR0/ntWIFKzX/CDC8O0BXBXy/YZJAz4pI9sDpDVwqYLEQ9b5God1d9HPVPNcT2p'
    b'stt2T4ONd2//IOS9rjYVFmgH65/C3bQHvmP8tUeyCOCeDrPRpK8fZ+dhARNBQj1i/1xDaWYXdEr1KofMxMRJZbNm5oH9pjLw'
    b'U5uRq3KYUUMUaDTnYKLxBFKr7p7AB5k7ZNyAyFd5p0gdS9hiPAG1AsBqwkgtBfMkyKdpq9TPdSjsxzxmO0QELL6Ecoe6aVAH'
    b'8TN1TcUt/5HezSMr3OH+mTmW1mkZX1rG56+vWHNAqeCsURcxLBFqgqD7xgpyCQf+2tvNpddY4ZwuNPsQ53mp+4jrzuVx1Pl3'
    b'7Xb7k70MqxjLa5YcmrfHV6ZoMfcPyMAm9Y/mq8hJ88wydNrYhJqFb/TfpxpPIE7C9+Q//Ldr8upLGjVYkdg+4WPHufh4jgzq'
    b'QO/GhlFLDPAvgsvn8gnfJZ+kk77Vl7lQPKfLIDA5jbMDf08VuVVGNb1yNOQWE64inKXn8tpNb1auQdUQULeqg4ScpypibZwJ'
    b'lpOKy/GkjNQ30xpgXl5YhSETLAO87Vlrd9zbRR7+/oN6U3o9t8MhHD62WRQZsYHuhRS+uocdBG067gwmB5NbEKZIYRrjJfUp'
    b'Td4UjLyCOFaBDkMef2hIPF6Q/TAxwIgimY4NHR+E9fUq+Bz6M00nRQg4P6GsOnzehwOOegyqt2W9zSt46imRYquAW06gwYfh'
    b'xtajEb4LgIFVfw8R2Zd5hMWSZZsxxs5Xi9f7SifVoqMFKIXU0vd6vPomoCRAT5O32NBbJ69SCoW7ss7EuXpvasb5THUEHOUd'
    b'BceYKDI6yoTVvgjIEU5herWlguNQOAmVFohulIBc7oCoA3tQBUC1r9KQfc++KgGFOrz9sRlI6PBR/gT7fkOF/KLuKGlwPWWn'
    b'FzvOfGq3SQoD+8d3fcjgFHK0hlJ4AmCeI0guemeKCquVm11LxomwsV9fYXLE2lAmUdXM7BGS8c/pk0L1NkFeo0YOVCqCQCG/'
    b'TxC+JarRuigl1Fjrgqo3g6z+njGIww7eYUu23512bjTDpkoGYzmqDNdRUTKSqSqjmu0esYrwDCSX0fR0q0kCt4r2BvlHWlCi'
    b'Ms032E/veh/Wu7W+DdseZGkGW443Q3BLHY8eDqPUxlaL6vkgfhkr7wsOeKAkrMw/XzL71eQquo2KLlHVC5T2+g1NZvvOlrie'
    b'UT4Sgec942Lpu93iLhHIKEaQJD/jIQdLKqbLfVP6Z+HDy195nm278yHRg4xkHc6cyrTg/ND3DF9HBoRdg4VM5HoR9wSdWeaO'
    b'JUOo41o8KQ4Et+hO+ETVXsxjvhqz8P4q/lgZmwihhCHupjkKKggg815o+PlwI+qmv+x7FP+BwN/HOP5gkQ9ORTKeqvZs6awT'
    b'pl3on92C4ANbhZBO4RsgkefLECUsAZ7uV3dzUA8FY6x1Qe1v5QpvKVlnpKdHeeZnTk9+wUX89XxKHZhtZASWpi8FAaGZbPsb'
    b'f4qORBGF8gB3X5Atx5aOA54hnm8L9JWVHtPvZ/Ojd2qsXpbwGXtC/6iIOOVWAhuYHYlX9Owzuah0MpAa4L3LagxYidf4x2VJ'
    b'T7/QBNLT2ZuRoVmdSmpwdvV2AMyAfSuvTBt8SvnvHLu0rrPh4bHdSsu8gHO+5cGVcVbMX0XxSfClgJQ8azxEgZUdM9caR7o2'
    b'rU27UmF3yC3IjnApamu//rf6PFppCHdWicOB2h6ins9pEw3q3Xlj2zurEiNWFMMzP5ScB2azJI5nStowt352WlFHxkLLnvHO'
    b'wh+9LGwdZYk4iKHNkGj6GRF5IIf56DYHYx+RDt8uScelzO4jQ1I3eJ4ogEVTj3JqfWDqG3SSMFuz7eoeix/b44WnSURnunBK'
    b'1kfZCIukluVHYQjLlGLbOnsnfX+Nhb7WIxTXBh+5DisfQgvZDuEapWv2pZj5Q2zU62gI5ZamK2FHWJCrQVCb5sUo7T7eW10r'
    b'HY+ltNILt7IbRUCJuO19eArYRZBFnzcOaSreLeSTIFtC2qCENEZJVZAb59Yeelcevec0/9Pf4WGr3Xj/+B2bO4fmQJEW2L3g'
    b'wfHtJBSnNYrJYL+YNMDOzOxNo4lHZUsh8Ynm0fkoe4AG4TDQCOpOzkAez/zZYPKWAsd9eawKWJf6/mKyramfzm5ko4J6Ayw5'
    b'q0pMBUaZYJWU1mftfJuBqMLdfV4JN+v9aJJuOR0a2FaHXUkZT3Jqla3bQm6chCqwotWNnxyFFcuSfDy7NuPNU4n+GUotlGri'
    b'uOS1JlNKfRKmjWFvASd1om8F8WA75A8Qop5X7CHPEVt8p6ZX4o0TWP5qtuu8fGcHHg9Dm2xIrUwb7mqsuU7u6V7K6T3wm63v'
    b'PnLh2E5BY0UIW1eNpoz9ImL8RXxB7IQo1pYTECQtJRFezk+usVAB2hh+GhOIoeetYNwD33xMIbVNrW7+oa8PlQQiMvuw5n7a'
    b'yoCneuQ9sejvR8Z5C/wL3T6LtIQ6DrlLgD/E4hbC/kG+GdEGt9krp1GATkNHkzkgBmlMcF1wpaXjb2b4ngeKhgJa/jlmg17o'
    b'TBZxfczBS5pSAXzKgxuXN8wsXlY1dPgyWej5BQYqVB4kYMt82KsmHX2wvuzIDMhPORod+lTF30Zx9DVhKknwsNZTDoYSAZGl'
    b'sNjTsO/r/sjPs3cgrX/UhoC9h3rGY9ARvzxBhnwNpN7DDSWTSnLsCM/08tAfeJPrVZorC2/oFBEWMoS8n2V4ALwNsJtyflBM'
    b'IZ+f91iJf4eYCHANLzy3oU41gxDsdxtA7NuTGgCzDADDCKckXlNdTjeBqQ/ONsXp9PNQ5sosPL/ZoradhXQHdL+Jok1dN02V'
    b'lVHFckdLp0cGRQ0UfjLvJXv+96D5OEK1PqHiv+hLOqscWFYdvf9HJZek2FU22HHs4oM/FdtythDkZlMf9ONr0qNvriOP6t+c'
    b'suqojCJ+C5OmjHGUgCdDIvIFGl6FubpekF4ALXsMFNK/L4b1oy/BdhUbHHWZX9topm5N+Sh+7Dc0YQREVQbwKX0tGf0tA4Ke'
    b'oETsCme6Sb6gjPtbbW/7hUtZGzqISzOg/rhGpMx3wqYv4Y4Xw2Btkx0ZlgVH7jFhx/6y4Sg21XHbSyDmuOZNl9rdRJ9VZ6hl'
    b'GMJ8bZjoakvSySQlqBABF1paaoIqOc4CwjnSnqL6q1WTIKOpqnu0Kq7tB8+vUcV2HNtwHiVjpKiQWwkViTjTBF3wRzjBhz1n'
    b'+W7k6oJus46clAHXIEzxPtiFcYG+FbYfMC1/VI3PAhmaYSNYe2pcixAErId/ROSAG7XdhgxdF3Uw7xdQJyCgj1Ub5Hg/IYGK'
    b'8X2W2yU128M36bsO6xtzjr+wu0eUsFEksr7FbsWN9ng45yOxB52MhOpzefhzBkIVzZ1U75wkI0fCh600GdIqA08XGLIVCMM5'
    b'J7xVtXdOPx1bFyTqQtqcdRUI9t4Sn4SpiQBcvfegVsp6okZWO36ofPCUYbuxxa+rCMgLqaFGY9Oi21H3ybM7sLhfAf8RQIog'
    b'R7hIYeeGnAJ+fmaCKUpXJmr7kKbGU9GZwlBv3z54NQ0hp9acaP0tqrRximp/6IMIL0QWaOwaiJO1K7OYrrVoZp9OYRy36/i8'
    b'iFraRfp2oSCk1o1bc/JjApSNbCv5QKnxj21hIUUUwKAcHfbYd+07Ex91QGZSOXslBvnzu/o0VWyCp7e5ViSZk94472cc9xno'
    b'hkih9S1LnZIyb5WRn/z+ZyZpZOlcwRv0JIikq4qQi/5HZ136mJNB9muRQP29t76dDCwhoXgcsWZZo4bWxfXSwuVCvWkDkUyx'
    b'cCTQcI54dZELAXOIwNkuW7qkQm9TD2gj+HK5mcI86H6+wffu8pBgN1r4mbBPmW9EMwL6aI4C6yyiYecs1qu/o6oMRE3NdET+'
    b'xbJO3LDKu5NgOFoDOiv5RqnyhLzB0oMPWlmqfjOoFD5QjwoazMcH0DwK7cO+nG7x1wErhNRgxslQnTNz6WWuzJLJ4RW/mgr/'
    b'fJaAy8k5IKnpULTml16XiCkP/9iwFcQMUpnfKuGU290s6QapyS/F+i/3djgDavznh6W1QRL4Aiwl0EFnCKWCXBml6q1JqP0S'
    b'QrLb+SBidurNitL6izDFLzuFSwOQxNmoD64f8lda+LUyfRpKBM8hSblCnGdZb0vvoMx9gKblKL39n/YX7wfVEIMz5zCP3/Ak'
    b'7fCXSYHo96mq8gWe0Nur1hcFtaK1In9qxBwJ8ZeThpkpxQgHCZ4l+oVwONcN182NwiA3xOElNzYmsTDaeDeXwRb/9kM2T2tu'
    b'2z4Y7donmd69Cmp3P2wWGdu6auNeoMHLQL8mNgPeQFPph7GAh2n8Fxl6W42sVK9P28URDJ/NhdtYoqZT63SVPeUb/BoKabLE'
    b'Njmn3YbTsO/azdzmnw1x6oio1uGIvzuzqfpr+yM5fVHiIJwOwcvCKOVvQU3Ksug1EXEzMilsLVazBCKPxq+x8QsusmA9gZh5'
    b'i/mi2840U6WLvVuyRu8R+hBeAwuAiRjimLGNvQdZMdK8hQP87sEsnaGt76uOY/JYjevbZhjxpHYadGEvdXMLxbN5VkadVLet'
    b'07UKWh3FeUYiHyF+MtbtLN6Lo7rfT3Q9+H8NO293wM+waCMahDhWnxEMkyjxJELHHG9w1soX13VAPWbWWk+iRfCdesigJ89K'
    b'LxEFyZ/TJ+jBNJgad/OOUFVdEt8B5e25jTAlfnPFo4ntA8DHH0Lkg2ayweCq8pSXvgtBJyJzncSFYZEgJD9gCdRYzb3BbIK8'
    b'66UHeU1iEC5fN79+UgBYKXnEYaU0IOKz5I4lmi3e1evS/mlvECwYPPRi50GTDWNI6GSrNB905KoqHMwBJ4TCN167bZNiuVQu'
    b'axH13vIOTGUdlIHz73Xw4uGm9RfOegAvVq18tSKVGFQt5rIsT5hARucdbNhLycJMFyanYfHDkc0V9a0LAofsbviEFn+LfKiz'
    b'WEotCY8670XLBrGbQ9ic7upcmqUSqS/aVsbApceHxpbFunjgIx/40U5XE6Mc1Aws3PIEbrYxZ0gkMbABjdOZ7i6pCort97Fd'
    b'pKhS1nscvrzJTN3OUGZbjufjSYlvki2ai+dogheMkNuiqvfvCWQjCYLX6VcM5U3AvhaH/bUMw984783iM1EHef1FkWPFj3rz'
    b'HkzoN9EpStRXGyX1ck63H7UXk6sQpjcVfqyGgOoQt4PoZb2rz2godByOHjEIpN5q3bnC3iN/Y9AF3FPsG2MSm6kXAETXZACo'
    b'raYPmWRceA1HzMPckIaDMpjLdTWyPVKPVbtVHgzAczpbvkQkIg4bIw8Sn3BKJPy3ALwG4HnLn7yQoyGXorMVuM1XuilLS3jI'
    b'm8RpxIPeVVTjXJgvd6lCYGL1a4UdbKZLOfR4B0I6FjMbFBPaQjkwGzGotpk4IVa6ZR50Y7btmEA9X+VdvZvRxFnKaPWDQKjB'
    b'kah2AePj/iIbchEio0pHNEAVFhs1ZFSI13YyiLb7IbAR/jtETfEYQ2PXnFvUPKxmBTSxFPDDIYqUJVtXLKfCqUtpKz2yHcET'
    b'cc19JtLiq6MuCJQuqQcc6/IfbWXYP5kx8Rpfo5lFhlh6kK8rB3kGu0diyLlm6Q5xAzndCoaHuZuZip7620EFf1FgcYxoaliS'
    b'o1GqVInTfLiABjcMzOflKjN/8vkNxaaw/gPhZvPJrI1wWJKUGcZNf45e58U0SS9XWDduUDR9uhAexppv1y3WBTaq4umTAs6q'
    b'PHVN/hL81fMTR9+J+H8mZT/Q+98JWhuhstB8e0kTMytJ+rHSCOg/pW++bfYlhxlSodigCDPlpXbpr6J0G0fwWId9xiGT8zaW'
    b'HmiD7ZpNxYR4Ruzss0vhi51hwe4jmTGmzzrT7BDpacFUC4xkUzzwylJ0ikvqql/oDo9EA8wCqCGTIJqWTs8nXBZ8Sez3E/K+'
    b'xmeFBzUfKSmlNYCrgogGR2Vey2NxcmexoZLcb1ZCf6kSO07ATHnmtx4Aex0UQMQJy5C2Gl0Wcai1hXFpqqNP6ugOtzGYn9he'
    b'k8Sli1CKl6fcXOuOkAV7c/9rXHkbi348qnZzWABQcSaIA143UgltL565epWitMg14Bywbd0YPBcggMWCkEoxeKGrVmogW4Rw'
    b'S8LDEnRwe5+O8nlfnlMfnZy7kzHn3odf9M9LR4Fe/0VvnvvjYgdnKp1tvAG/I4xTecc26tITVQ60eVDiGOHSiMZti+5WXJl5'
    b'jowj/fGRhp7dmeiF85C1Ee8LlpiGfnwz9SJL4Soi9O73jnEhDCX6pHsJPp7X5yOIG1oeb6nJarD4eBsWkLapiuYVyBDthDKR'
    b'L5KChg/98Sy8xdqYA+swmZdephkvHuMWl7kiMNh4+3nWo+wAMOS9Razkro4u9apTqE9gIYQ7j/1AIwe0AphCOP863/AXhzFP'
    b'IO9FFOS0n9KVi2BhFaScooI3gm8liwadMYanxZgmBChj0WHyE2WTXk8ZZj2Ni4KmA2B3HzF44bODrqzwMyg+wAoGRwJ77Kzk'
    b'Y6frqGi6GMOkkIwW0K9ycbL41VkoZeOFQauQ6jIU7Q+F0yvX3XtMwl9SVLIOYv8FQBs4poDi4SZnTr/lwliXRj3JxE32yit0'
    b'JEVXvWudsslRaNJLOULA6MrfYRBWbvjdLAEvwzNL/Q3kt4DKkN8eVjPn5JXweT5gLIebaZfHE5LF2RSwE2FKwpWN7oPlJpfC'
    b'gtG65/z+/Kwvj01O1zT7Scf7GE1aSnrFbHpjXxRlblLexPakcBopGxVPIR9CGEu1gjyW18UzMN9nzDp+Tlv/iqduXitN2dwb'
    b'ReuIjUPPyb3RRbo4ayYAswsiFnTDogz6fnJ7HbC275DYpbTd95QJ4XXbHgOOYmkKL6UFOsRk9CKrBnMMaygUrfuStosNuVFv'
    b'T1rIr03VLxfsuXSgIkcsmGPE47aj2IjMIO4H1BaqoL2ZOviaG2v4slfJvgIimeaV3tAWZnDSy6pFN9cY9eg3x+ZCtwYH2Gn9'
    b'RqsGP3B6mVrEUxFHgJKAbzbLWxiOemJFwOeWfg4yscZGUdT1TNBmkDoF0YAShpYbo72y+C14FAPWVxk17i2QxS5Apa4upG0w'
    b'c8joKJV9lf2twrY6yUJStub8nHh/VfEMutvdpm2GZL2k3vMSoq3vkmrjDEua9ni+tFnLBqbMUyJ4te7KyUujS5w6NvcEh/Fb'
    b'rQ/fxmEycmd5kcLlO82zP93QWXn8zp9tdqb2/5uKHtGOGyGRu9LHPTihXrDG16sEvwVOGvj1jKuEr66Kb1/GwO2oxFbKg00M'
    b'y83kknJ2Y48kZjcl9NWJCfgx9digAoqETiOeq2cVe8V3rMuVHOBDxpEXTQw4iHiBcDn67pz4hJ6bHIR/FiC+6mce/v/VJcx+'
    b'TfNcZnlPyhL+CXP7ZxziUnt3iw9MszL8s0o4ycCC8LYwyMK8JBhcMv5VIUlJJ6ASiPBOySgI2QFaDjQqeLJ68uRQ3TnJU1iW'
    b'Ene1eztJtRxViZ41qLslTZAJOyd1dcPXUlRnsq0FNXtgxr3PL+3jixxpo6HfrrojnmQWaKqjrwpTQfuMX2UMZ8Z1hK7/mwYg'
    b'auOBSHd6caC3jrlN/DsNAMTANwJTSG1em+yC5R2GcexXiVbPg+vcGDTcItapVt8GVa69clgG+2cGaggb+GjaB4cTRbg206FK'
    b'fikaDMiBRiWZbMjHH5h8txYTtEJyis4eB71wIG2t7iLzx2eHUZCfLNHBHKLgRLuWEj0FFKpUJhVmGChCdLR9+AJJXTfcKk+F'
    b'Py1/BTPCwKJ+pUbUpAtyapiL/dWol4v4lQJVQ2w2y5guX8zr8ECzazRjHaIgk/AYOKUxQPmRLbtsymKey7l6TmkvZm4Np35V'
    b'zlpMvHc4UMmlY1RfZKjz6bjKjscHyliy9v4tZGcg0/aALo4rbeRh7m5X51E5a67fzIc1QjxE3XlnhwJBOq62dqD+Ykjl1P96'
    b's3p+2yE4tc7oLbMiUBgocITsTgTu8Wp/iHNfADWLSawzbpE2nZ7DZWLvrf4YAQzn/4ZiyQafY9xZVtK5AwUKumCyC88sPk+R'
    b'DKjNb3xCNiyuNSLYYFkHMnTDXkRPIC2PdVFc8i+386+D3DQhzW1w51hXGLie/wd7+Us0oJPFvRRIweKU1cA7tL5HA75kEmCs'
    b'hAuM1akv0y5a5GIfPiBCg1wrdgHe5hiuGcasBHq30+a2xIp4TGnfkvNi2RQNE6zsFSGIHhiEFQO3Hr/wV2T/NMvY6o4NFYep'
    b'5qxlWEDS+x/T4fTqumrE0vPVnRcQxMXM/pEvMCTAi5QymFufCgLZtsGmMlt+rdJ2cxlMDneFdx0PXQmpPZfFeIxoJQjR3PnM'
    b'kUqTPGWzfi7pojk/RowLfAVEd9MR3C6Qni7XI2rX1JAX1wRj+a30sVpZt99mhvKHFbF9iaPmTdYX2YsLmsjRroVzOpQcwEFS'
    b'tmBZ1e72M7DGCrevfhvnmQLtsDpRAcFKkSlt5Tsa3WiGi4osrOCxjzYrd/MRf6eWUw1gF+hL04rgz6sozpr0c555BRoK6ohb'
    b'tARaANKOReuB6u0gNs3JS2z5jfvYS/bizmbpLDmBQw4yoj53Gh9smOIhdIqM2gJh8+ndufV81jzUwA1FSMyfVK3sHGZDdVWK'
    b'fHIU+KOukSNwS3r7TndtnzGuakLDi/54kDcqLVs9CakDcJnFIYD4SaFBNNwptjGtQXyx3Ee6aHvKSrzniDc4wBtyQWTjCuIL'
    b'3hlzUEDCiZc0SWiTv6XYaG0cDGokeGnHA7KSb/QjaIVm7mjhpd/WTf871SduloHnvKr8EQ59110oxfupJ/yxPhwkt9VQqTNX'
    b'DrqHOTf7Uv2+QzvRU1rK/QucvgRrO+g7hjGHl8DFFh9veQ6Incl2E5Y6vsBH+bAdweNVaOxQFGXiAn8XgL78GSt0zHVEoZHe'
    b'b+HY+SQhrOim5wLVeVr83sVHXCUcfuqGkpoyRAR5eFO0HV9FDeKAENCYNMfnWO976XXvECOmXrSDl5EiACx2hjwXUPNlPmBE'
    b'OkYJv/95k7AslxOYc8nbwY+jMsux6HpCVjtOl+ZeE54ZZBZzLC+PBmSv60X7Ycf/BurY2wKLd7SviJ/w+DvM039BGBuIHIKh'
    b'Cp1luM7Kw9oKRzCkIKZMUQ8F8nHoUDAA+f8Ht4pValRgJlggnnV+ky9K3MdsyVF1Nt7GSiY418mNQF5CHySv4QTH6x25UGQ2'
    b'bSqwMgFXHdGkav8hfTTT1jcSvj5VpijY5VOpzFk1V+OP9codxe1gt062Yqz+UIKNUDRZJ0uHkO4KAv5wqq9Uan+4Md8FogHo'
    b'S3aXvop0Yh/W4/DKfsDrZNfLiOSJ/CSrONNTwMniI9PRlCougv/KVhvc3bL8g6ILMuYpBtaY9GduO9i9YoY+nMOoG67oClGR'
    b'15hrIeSR6mu+9Py2/YQnJdB4P4b4ktj6Yi0Bdz2dVevXlmeCFDlhXdyautMd4NDsbm+vV0CJYWu3pZumnrkBaf+caJ+IoReS'
    b'9u5cbssdh7v+3gBTuOyiljxzZSq33gv7lNs+Ib3YJJdxvESOZT8j9gwj5eyjYc6DnlVV7ytq1Pf0Rw5PTN/GnxhbS34ulG3z'
    b'v0/aETZ1csJ7IrfHQemSUcgVbNCCPu3C6BQrm4ibUWsOlgDoqDguiZ//LNTZL70uBcAz2OB0nVrBQV61pWPv+XELfNMQdQms'
    b'y+7ozOrFAXocirNGeL1nfvAB/1zeoXPGgEpY4DWaET/nWd9xWxzeQ3gqLp5+m/U9QtDJD3Qv2mQNumTOybt2tIP7Zwp3Ezh4'
    b'o+wZb8J+2BMC6T4UeGepIOohT0biXhF4y5nGFhy5rK3YTkZjU2MLASqLJMx674MunRxiwGGaEKfrMsT7ONGb1PKVmXgJi5aX'
    b'i2V52DINQ7SxjiUAGGzh/v2R4dNW4O7lU8YCqWtFH3utgmrcZ0MZEY+foahh9z81m1kSWSw+bnDsXXqPoo1JEaDsJvRJEkyW'
    b'kCGBZtf8Cpi5OVl+6O32ILu/GtATxAUA0icYEv+9C9TabWlmqAdDLKKgq+gGrrvRyfyWiPbIksUq0f/Biba0kHItC5MQ3kfb'
    b'nz/my2QJ9VqDgoBFyj3E2HKiuPvxTnIqhs2pkJCY+2irhcuvZwF7+hzTymdjXCjDbrDLQ9QmqTAQNp5Mb3M1sNcNyJhGfJqg'
    b'CIW41re++r9VKRejv+oViQtnklBasfnr8QI7OvSkbiJfIVSQPHPTwfTBEkrJ0roDt0fiY3+0N7wTnLA4jwSlPMPihtL44R7H'
    b'IZ/nLTU2DGyd7Lq8YduMn10MntQ8NzPRrk1Iq5iNUGOMH5FKUfi1o2zraCjPMiuDs44799n/Zndh17VtuTvuQgWZ0RMHA+5+'
    b'VNXWyotp6Xj0912hgjLekx+IF9vr4yS7WjTcuEXETEXeXNNbwHOhUAG54LtH4zMWYZx6sEQ6sUkxOhDs2ZwnNdROlgaOM3sk'
    b'keuIRHGyc5gfa1DbLAv4aIWlOqkiTJs6PKF6WVeWhYzgOU8HNVbOu1mcAALoPd/3GjNNwaJ937Y2dbPyCTql5If+J1i+wkgJ'
    b'2Bx2sgGkqWl+vdoejoSejtNm/vI2AS9f6lW6GFvKGPKaAEpk8d6cTv0fairLdxxPrg8ZJKGdr6doNr/qXSbNMPuDLpLJ1xSh'
    b'QSflxRXeCQ17U+lbUorHWwpiTwYofPlnPbHBhqj2k3f/HgOhN3ByAjvFz8eBfsIqj0wP6RUdHkAnIeBLG9i+8+CBhWAuezd7'
    b'jTksmXvUSfmy4iQiAjRmVs7oxC4YmM0udPt5iHayuDujs+NH0a1FMjyeZ3q4enW1ozog22zNaPN9EA3KPk4A6XVUMOt4ypDl'
    b'Ui2HVch+6tP1f+Xte/16Puxk/KZL/MT3p48Gto+jeaQjz9tbQSuCQTBc27MYtonL4BNS9wh8pfi3Gglx016GIspZuaFyDsBA'
    b'vizg6AgPkUorw6ji2wdNCJj76/G1zE+WLR1hJ3hftLYyEHw5DyE3mjYhQ6LTxmPHuUpRYh9mcsM6OBLws45hz8k88rIxOVMq'
    b'hd8xP1EDvDVew3K6kt3xUmeD6dCG+6ZkIUaxg01NO9og8+EQTlhW26TA7LQnASax54TgNqwyeUU4FgLWpY3KezxYTk7FQwPe'
    b'FncbsrzvpgmM/plxBXAeSH3eqa7RYZfRGiZbbNaATnn3UEB09JxuGprk1Upsa0of+LdSsDePqK3Eciyv38tjcBiDC3TryL2s'
    b'nvOVkZDEeqCwZ196mr7sOu15OwzGsD5IPRrN/Fe3DJAp3NJ60OKhJnxlTY3QRA9es/UsEfy29/q+Z8i+hKwBso6iOiNnf6U1'
    b'OiNio2DNvem/3rWWxxfsl/goxDLMfWokJRrkjWo+35hfjeEPXdwNG3d0SgHsbMgteVimg6CHZ04I4BHmq9bSq9J7CD/bp01N'
    b'fgQr4TeCka4xBIeW6yyM6isakmiq6QX6uNvm1pIwKOoqPtCVeNXIzSGXqeUrRDfo9MKU/af5tPeSouIQJfe6aWlFGZvWXAAT'
    b'JzT4DSErcUY++yoouY8IsaakJV9ByPfY3lgWrPgKgwllsWEKHA/qSOQr1mRx1ox+H4aQcfH4mJe/0M0Vtrh2jaKt8jr83DjB'
    b'6whsOFsaY3AVhNvol4oFEU37HX3WKtyP1L7NVnr1wmMywZe2Sg6WJZirJhpLwqQHHONwZRLHnjI2XpZh91SfPhCBQ3Kq2A0+'
    b'OMPPYn+dBw4aQZ1+L0npQD0IWwaTSi16A8XUBAuxymUGLzbS5MQQ3DcUAg9KoB875zGy2zshFvXJwGDhwoNFgSp2OeTk2K+0'
    b'NnWXhtPBZdh5cFEBBWA1nwxraiHKr8tzI6wXDECNaQCE0dXYKbKIPN8zHj/EAZLEO7gUycWEkvxe3QmAU7UV7QUpgN4NNNTQ'
    b'0WKYDO0UxgpnJwdCmo/da10YZoNupH1Y0r7a8GoE/qr4JvpHb1R+Loc/iSFAl24XzEG1h1nRJbQLGU3fKZEEIEX2w+qiG/VL'
    b'cGeamTJSStGBH6QRws7jqdzJe0WPBk2mbEjT+xXhR+ptKqF75Sqq1Fe+DB9eLyxbqtLaYcxAASKRdINanAnZmNZq2D5Rft9K'
    b'utegYyiAW16KSU9hGVrnK5c3vGwFgUfBJNyJF2mBmLCeirCuM30S8FMHOK5vDNYGvGXLNWmhqqVR2lZaNkldGZwWXislszsE'
    b'uy//SwDdRe1M5maUAveXsHM27fV2pjtOawrh2PELusGgCsUg3Ywar/GIpD8aLgM+TN59SRobQ7yflTrQdEQEzPTGDV5auBX7'
    b'2jsyMSjDayPc9V6K8mAAvO6Eyqkdv8kH4dQr2iK2kbBpRp/SqMNkqE8MlrNWjBuOA1Oa+iIrl7wmtyQwrX3gQvfqT8PkawPa'
    b'PLJvW7yGY4zNXOEIqY6u6SqTURqDDE2osz8wbZbNmrD0GdJ2xLlT2hIDv8jVFDYtJL8ryqRXFSAJ9OXTVUVyob/x2mcUYarB'
    b'qlFHqvNUpBG9ohQWMwpPwrW9ZjrvKW86+zJHZOyu+hiUgt9RtjoFFo6RH28eqFxf303Am9RMMqkDxm5mQXryUeYvcVE9V0iR'
    b'0YGLdr0gJrlXIyoAj2DUpYk9om1QFxlwp9kYGlu+MvRIFiHHHY20DkiGs5XletgB2aCg1RZqgrglssODVnAgYteCuki17/sY'
    b'1Vx3pPat88YKpwDSSnM3Ov8Fkh81wge4i2nA44pT1AM+SOVIFeTsb1pT1qarSGrHK7I/ZhgjPd9vMIsw8Py9OgiJYOrAdeES'
    b'jImy70XpTeAHN1wHRL25xk/NyvL/BrXWNoI/2quJVRg62YpthOHCZelp+1rv01Zotav1RLTbY96AwOHNnsMngmCC0li0IePQ'
    b'N0yCxyJ81BGxiOhqKBxjN3iLVLcZyZfKTxjOFdBo2OoVKWEql2yLmxAwrFzSxb0wqlQWUNymKe709VhUVVJvqLy63kPeBkza'
    b'1Dum/jlAs5XWIoxKBrN76t1SErBspOK9xMiySjlfJ2eSxU7vxybnqnDj91u4X0pfEzG/Vthv3jbdn3U1r2e4nAfhy/NDYB9d'
    b'YQxqrnoojgYfmqOTu05hIn6qt5i4P16rt2rAkmgsIj96yZ8qahVEUEe/sa1hjYWvq9/Ex9d2CzccDP4cM/CW3QfACOOTIk54'
    b'KqakW+7qGfre97Q3uzhEbRpap8ZMmJO7YCIUfjmwQPvOPnEHLAW1y/I95sVX7sC480+Mp4AuZahr8CFo3Kwxu+H//PQWwaJL'
    b'VqWqQW/8KuZSsStjeoTuHJVbpTNNgICApMdkd0QLs+jiZ59T+FxRPOL/ir+pmSN+MRVQ/A26rhDLtpStvCCYzuWekRg7z1PN'
    b'DASV5O2By3qsSxS1/KKsQWwLCkzj4Co90w2bpC70cFLLF+2YXzLOvm0oN3eDKv+SBEDBL45N2GtBIxm1GYZhfmZaHSF6dw4F'
    b'1clOynh1+YEpOzu6G4HnGqLDayt1Qz0rfaBzRB0Mned0oJdx5COM5LZzCEa276WcpYJ+ewzpR8KjfsFVNo4wUpMJkYwjfXZA'
    b'gxHCZCrEr0oP/HqxtQurCpAP/aNWbFkBbWTkBkX4vEgmLgWOAT5m1uIfJ01XzeEYcI9aB9jpXnTCb2OXwzYG0T9MKxhEgh3Y'
    b'Ot70bq/LeL0iNcdHalINaRowxl3akrdAu8gFtoKWukCKbOh+SkLT5mio4WJVB6A+TQjS3pYJE715AtPPWdy4L1bKJs7kb8hy'
    b'mqOzAOscx/S2DIgAqWRaiILroq1fpGFyIglMT6tCvJGc9COKBJSXh/yKNCg5yAcL9B3/i+VBB018GUuSVr87KssmxXwK47G+'
    b'jDAuxC3VnqEwFaQ+L+gkxcvEFjYMAitL5iWV3F0lq+t+xVNUUkHW6vL9pgUoxD/U7M4CkXIbvyAEPyo94Wh8LJvXqlxYfptL'
    b'qLjGgvZypEDFtHp+DSNgAclUaiz7PbYHAPOpYaYOxuFfT3X3lsxW6rI9xsQKm9rQSkYbfapDfrZ/pcOsDLqdF0oP+vEE/Y8p'
    b'KDGC9i9WVAx37R91Uyss9o35iXz95LQDNUmUZNH//QxtpK7kq86d0QhcgzkxhJDyZhd4tl3JXYn0W8Pn+13PaIVA46r/VrPu'
    b'PS8VYIQ8fmnOcmJcBs+U6mIdRKqQS1ySqG+PiIBQwQfkiHOXjqzSRYuBRMUYuMRYGwCw/w5xHPAGzKSWmq5V+n65cZmDImVp'
    b'kZ3TZ6+oUn/8aVt55JPRErASfVDrRSF5+tyzExV6VC87K1M8chvvIhXRpmj7zhNRJneGezt0Ah0HTaiqqiE1IFnnuq9ei0Mk'
    b'oWbkPU5uPDpubIwCBLhGUfzLYWORwnkdyfh/lPcBl/JICgb6Hs3c3U/HuNpGSOsW1syBz9ijK68eiY3C+TUOne47krOr+F/H'
    b'AAGFZKGeOo/+VO9XdXEk+V1cXQds+kQsdRwZunz4isl/d4cGgpngxnpS9Hf+uqM7o2PkLcpgv3Vh9k8M8H6TQZgxZT1O+2YP'
    b'hgYsfViBQc6ca4WAiqsgarNsfpYm0GH063gPSPd+TUJzTlPigdTxoMKETwH+E/ZeoOweHrHqBI25Bx0079LOL7SycprVEwAu'
    b'QIodpC0fg/3gfeSfIAubPP3WifkVazy5nvoTEd1TJaocmJTj9X6U6a8hmk7yvZi8KJYdjHvuOgHMSqMADvlloClDTddF1U9p'
    b'hNt2YSgLVA0tcMxv50SqJRCOJI+FSCp0l5SdsbKfmpFNxNscA6VgY/3NRuyqcSHhCdFcVlQuHiFaAjawhiDJC93X3UJiT2Ha'
    b'rCdgkiMv5aaqQbNMgshYFvC9hKwRECLBSOJ14Qp8dVtCkchTKwuClcDKMjEswDz6KQ7pgkMsINWPi2CgK+w1KGkT9sa/rGKI'
    b'MK+LaSM+YbDXGtL8OQ+5T5sV84r2ctHSkAu1xENTd57nnO2LsH8XtVfkgzJi8ALpdiF78azsXzdJeBArKrYFkjz6+SR8GwVS'
    b'VnHn72fUVK5Qq4LceqS+ca/KkasdJjSmc4ihRWW0Js3PCHiYEeabOarNnBGfvESYMbpuBDUP1pwGx+j0gORRxHVNdg+PAcK0'
    b'ik9F9Z1dsmnWlUMFUij6TJ7JheV98WP6elYUOY1wNcyEYKfKxlGJ3qvvdS3wf2yrlQbtvb4bHDfDlIYLO0irXEy/u3bChDH1'
    b'iymE8BtHR2iFC3yyz1WCpq48KyOvdPT84Mp3qZhwfGmmkiMTWkY0t0wp7Ec8j/LjWuXFQEnp8U2hG0CqQ00S6NpgpjW3GjmC'
    b'Glj9cnle3cJld25kfgUCZfRXTqUtW6xaBTFDXlq6m6ROHMci0V/xHPEcCBpkZcDIuLUtfC3yqcScUyVkcsOt6BfHCKyvs8xL'
    b'4PULh7EelAZ1/EzrVs9G8m68dcniKXnly/pOpabQosHSEYj/PY4LRhtnqVY7u6VKDUUaSc9352q7ZsBRTNWh9oB0cI4ZVP2e'
    b'CKB6gaeTpttfz8LtGam+KmlpAw0hF69gFfjDI4GlxswhT1dEh7rdNXJru2LnIt5uimFcI3lg0yo7sMseaY9W54dCgcxH69+O'
    b'hWqBqIkV/6Z5PUKg+ioMlKFsGRyZu3nmP2JyhIwWCHm12mx2G684L9/ICwBKwXVDuUQmVUIS4/6qU9PFBUlecVV/Cuv6E0yo'
    b's2pK7lH8rO18NI18wkuQYR5l0RnDElotjADHJ+UMMQM6Ix43Z0cVcB8XMA6FTXj0CUkpINQZNO9I2QdQk7nmzsPRu+mlNxMD'
    b'Ic2Gki0k3ZjVTyqm+j8UcPhxHy9/cSWRxb36hQTseBb+7q4rdrg4JrrxXAJenRzyPGxT+delnVQ5pY6oCb92dTAyrSKz8R0C'
    b'2AGJ3xU4mpv5BIXztMPVsXkjrT8nkNmUhSXK/SBN+M4YV2mNTdurYm+T7jotSXeZFXxjhjVgY4ecGmxmoFq6N/rqCQpJIq7P'
    b'AaJ1EzUmF1sYl1+emhNfXSy+ruw+JBqOvxc1Dm7ajBwfNZSlxlZFmLlO5BWmEAcDCBdB8iedDfV2YZ+cdfUVdbQsJdC6CCmZ'
    b'6sa7sLhag8cVzRpvTsm05JKkjhUJkhaTS6H6uOZ7hlsoUrE6ep9LWHXAkA5aaT+/Msry+bXOwRQs7ZWdHsYb4wA4RfDU2HfU'
    b'wQnaa3Fb8i3LHoH611M5Wt5+7H3OnhdFdv4B1CBK5HEboVKWDA2jTEd5aTGS3bh8ZEzGLkV4h80MyW08a82XUAvNQ+0D2yqo'
    b'tKAh7Kdq9Q5/KKZjIZ6sE1FDjXIplu79yeelYZgcIGzx7W8XaTdEYOKc2AUGwS6t0zXpcJ8+YEmKI7bb/wVBtVwKh22nWXpL'
    b'fD4ArCdSaWSFQov7q2SzhCjUJGiLpwxUaRv8MzfrdqjQr5BP5UODqq7PJyv02/dn7Vxx3ecZgGewm+H9Qsb9uR/9az6Z/YVZ'
    b'cN16L7qWNSNCZrgoRQLOpiXlDu3vtFqf+5RTFvpYKvt1ngO23hWRivf2nmgY5iG5efnyAMyknfWP45Grdj2w+Vseu8Dwz5xe'
    b'q2stzzWUWPc2goWv6/3A8WnXN8a/nNNlny4gQOmd34FGh4zx1sj1T1w1hH9kZK/wkoJa2U8jgOMac6ny0GxYVHNLMCszEsoe'
    b'I4379AlmZcY7iEakYgI3UXgFXbUeXFpnioWSWExviKfkMR6n4JoVDBqY2k7DImbBr6SPZpG02zqydEyGXVLMCCRVD4s7y6t7'
    b'C4M0dwIUWloSmuQLDVDD8LBnGOzN/F6fJD6E2VFA3NKAEZIx9rq+o/6hjY9wzLViU2usMgqeTJKRncd4CZazxTI1o0E6wKEP'
    b'85aU9QQPi4oJ4wi7nQSuQ1ciHoXcpb0RiQ9tfmHBkQOCfKZWppAe9BaijAfh6fqyWSGx7o8wJIXrtsHEbThqS9yAiH57OnoR'
    b'III1Acs27RvFIOERjhy4OiCxl64KSA/ODoIxa3m0wMjzSXxSocXBiG+clFsne7pHgzAw1/VURExhnlpCcfcbtYHRvH4Pp5/2'
    b'nGNR6X6ufilMn74UUb+FgnGfASCbWpUEDLTBLRHsQ1uwqZ/Uep3BDaZgD0eXiK3p4+HAPrtA8DQJiJRKwf7ctVVW3wybKYsL'
    b'yPxiTSVrJ4vCCIhHqDMFzkBimBWlrTNbXQ1BLKrMzFf/HvoFDZtBktbgZqnzGrfP44Ar5rB0iSK9Guf1U5f4lDJBNmM23ZPk'
    b'VIM2fMUEpnuNXmIx/4xwbqDcDnJTMhEvOHdSMSz8/A3YqmMAUft9OEDej5LNq6xjqXoVvZi2RYzoUca7bnzQ6FSxFSWIjf4a'
    b'jGZUi+5GA/uLGhEQ4bgJ6wEIQFeV/S04UurZQd8a+IR9snxeUAcIBXel0q6MroarnJlMu3kyUY/goIlLS8s7zvWX1pUJQ9G6'
    b'j3cqGNfqX4pevcmEAt2N9x6vR0U0KNMSP0AKcs8eDfOa7d+8CjwWc3eZ3N26zF6lmbEkh/pbeCTzJDxe441yJaC948SuLMg1'
    b'Vno/MhocLguxUGy2Bse0ZTdD38b2bPqn/CLdQDVgn3OWDMwpwoXe0u9Ew++eJaF/OxHSUKIlrEuaVZAquTk/dyLNTzZLFNR3'
    b'xxTCtQMn3VVDunSFT6cIwxO4iv4XY8ZJB0WKudjLvpxWLZTIFNbxj8lGCf060K5H7tjGnbRpPnb7/6XPa+Q5FCut/7HS2R/2'
    b'CsrkTTUzDRVPFlH6FHXqqUo5nyaGxAUnMydfuhDMMc9jykTpTZ5rcz/VDRg69WxYgchFPpKWYRlnXzQ+2Gn6ihl3oWebB2H2'
    b'of6ABLRD2D23Ba0n0IbRkBQXrzN2FNsATDiDcRQHCuQYOzU0Q6+9CzdCdzy8rjuK6zstTbBUsthKzv92yeEYkE+aLmP7APSz'
    b'4YOYWbg1d5JCOsD2UE1I///ey7QIlI7K5iO5H2Gxox2Daohj9/KI5j30sf5ycfRBrhE10lSrzX3ARBTp4ZBP7plvO5Hp9KKs'
    b'kUivgcjpbPuoasiUBtkmNSrtystmq4lMZ56qEn4LHcSI25w4G8oL8J3rZGuzTN5kxZuWY3HQhc1i/DaU+pvflU+5kq/66HLA'
    b'4S99Pp5B27iiEIfl56TZ0kEsyNw+en+4pF6XXh5yTBco6M8BRaxkKYLFH1KksQEQe5LD8BQdjvx8ysfnM0tY/5Bv4MAvEX0a'
    b'qrGovuQmArPiyH3xo9rfZtz9waWooeGorqAGets4vYoVDFZLysvPX23grmt5jdaXbpwdJxbnac7NOmgqmBMhp4IC2iISrzc3'
    b'UIcsLyPTiZ7rg3dxCub28p+Hnfkz0G0xKljyt4m6NxhvdF5hKlHMCKyC90mLJYp1sjqAXDHKjTw6k6ymMWuCTCrpdNfXm2cP'
    b'G56F/Z0Q8P0T2Z3UWWZNrJFago+DJ+OK8TQY8rcQiOhmf3ylsvMb2eyHgwJ9d54mcYf8pCu274hPbib2mKm0hQo6zHt/nijQ'
    b'lsuqcRCfWn+MHuRnpvsdWruIYEVFSDhG9W6CyjBYkOq3fpmMaXASMeS12jgHqNo9GkRvoVo7qoSpVj60nC+iWJGqeyuLA7Vw'
    b'Eje+r1GUH1krjuTrGqH42KxIEiYnJYqh4kNCbFEQuQ9ReSroqy9MmbgTKnvkdt7sF9SK9DcbRJ7FB5yMheluwiZKdubYd0nw'
    b'd463qHYY9P/18grAOBYQgR48qOBzA0Ah4SAloH/xHwF9qfGfxtqDUQfROXib4X7g/mOvZ0/rRXKPIBLkMzOuQ5oMha3fr5Lh'
    b'GQ3Rff0VPlSV31XgtpMXye0ZIvRjzJzPzbJwLnVQ7afJ/cKlJmcELPjohraT+a9DI+TNMcLG9dMZWB7/j94+qHZgTTjG5TSC'
    b'85GPy5uJ7cCBgXHUBeZuzFAymVRF+MZ6Sh5FY8qvne8jUccnw4prLP2FrxYb6CiDDB5BYCpPZSRwB0zMlNY7nBRUuJG+EN5F'
    b'WvXm4PuERhhu8MjPFmzJXwgWoGsdT4XKV0FDME7c01nAR2+2StZJvSTzNbUGG33TnpYM3YG0vqlEUT4jngS+uPk2q+QhnY10'
    b'mYzlTNq6I3W14CyVDTKYPxrMkYrwA52Lt7l9dtHa7HDVxZ+XdymyjQ5NaWaK9bJA9K/myjF/ojh69J1w4AK0YqmUS4EOaboh'
    b'WGyHYzfe15R84b8XEUuguaurhZpwljENcuQpYtifGSiBTZjryCCizWcAExlBJ+KnoBgh+1LfSEpFAtChlaMNV/UeLQnmL+Ak'
    b'B+Ek3yEe5sTTy4ZeTiOn4bwNL+O87WLAa45Zm6BYzlVuOtAtg9MGwaV9GVxLC4RzDM16O40uLk8azkR/J1oxLFiH2d691VOQ'
    b'1WEGnA+ybzA9u2P52hWLwPpQLXC0CgPxPAWe7qQbA5IgJ6EZkl75PegJHgpUL1iHo0bIdl47LuhPNOaJebxcgW9IXsEfxg2c'
    b'muvqBfE8NmskqoefdZCLDCwN3ozQQh/soPcfefALlzedS0liWdrr2GJWYYWIE1bYbNWbW51fUBN/xbZMMIOGt/9C0Mi+m86n'
    b'pRGk+5zQjRpWtMgfZ6DKd8NiO2yaF1WpQD975AA3+0XfU1ry8/zMpAn4+ZiUVBD5KE4v8pHYzLCbPqW3P+g2TdPEKI91jIa2'
    b'ChrcD7QjE1nINUgZ7FBNPTlKadHEwZg0kdN3kdATo4c2RjT9VRkZ/rJWtiBDXyZpjLd2opL4SPiPhuwQQ3EClJrJ0xPakyoY'
    b'XelhTQU+krQDe+eWVd2t0pm2EuI56AZGL46nIP2Ov6U8TmBBQdKxM82JG7pGXXdP0Qwkczxk6HTOZRzbDe/Q+8sofxgGbABv'
    b'75ykISP/m13wInB2bflguNQ1YFr2e6OaEMuj9MexHjY0WbhzskQKXh+Cc/LAoIZ0sM6YaBJQo1ywn1Ct+XC3U3y0ycRVJy5B'
    b'WgLe/R0AjcuEX9M8UE9TgCsVuQJxjXNWGV74XVhFSa97PTm8L2hVl54PMRJXpdSmXJgtR0H+/keEc/I+079LYYeUc/BN71bz'
    b'MB7qHTzH4dpgHOaYWAZYP1ml70z4gkizECwaGt6XlgjpmjJ5e9MtmLbWal1+l4ITWAaDkgjE107wW2V96mVI4pKaQj1o6sMt'
    b'qADlTn4uncU3uOExbQnvlC6ZBCFf4Vt79tnE7OEZL1IPHyzm9hTjKMIpeeyrcYPWXELIyDHiwRME/dcWUVjI0pRRFXuaqIp/'
    b'130V1PqvDAYU/RDxpXwypfxX/n6+sYca3YPRMsfCIfZic6/sN6XZ1bMs8qKyi8kTXdxNHsL6XKAtAgSBSzRWWnZGZY5/6THZ'
    b'a6eDxuOH6Eo3YUiGzjvPDRDC1s6+tL4qpz6jJll4p2YswApiRtxr4tzVcXuOKTPKrRMonbnxIkiwAf/qVDIYjb4bI4QhnPVk'
    b'm8T11ZuZ2yXSI0trXyaElz5HLVDUDjkhyIWlsLu5+8enGUc70tW/oZ/0llJIm6px8Q6zpR80zfxhXK12o7tEgM3JNd7XeyrF'
    b'EUEbqUO1Ifq0mm7OAJ7r8W1xO7jcPUGSvBerrrgJQthyuSzlTYAPsySGky2a0A9pPQ6vJTSXcU0BVjnT5iESTkOvXmEZhE7H'
    b'5j+rE/9jg/eEpwmUayfrNqrw4KvaCEj9nrN5cMi7NudNtcPBAWf5aYxKKKSTwPEc9ro5G0qhZwnyD2D/Vt23lQ7/oWZYniZA'
    b'Ie1EbECdhFQueX+2FI5gU1Apgu2miD3QpSr3UHjRBxD/25ERYFhN3qCuoANznDHJ/cPbwL9T1MN21/HmPKicSZnWcSCybmAo'
    b'l+dhThB3X+Qd83D6XnoS4pnb5MSyGYY+tDAkby4LJKH7rv19ikHFKYEg4UAbMwhopq8usT/uSCBvz4tQgBoM6ffZQ3JKMRek'
    b'Uf5XcubX10vrKDJr66HULxkv+tBaVgsCdsttXIaK04YlomuaJefNclZdPbdits10pwu6DJVdxVEGsfXxbwi71HAmq1buALHa'
    b'Y9Al/xRPXoZuBriPEbbEqI8cLo6p7cp8MhvabnNMUTdwb12u3eDu1UXgsCy2tOZ8YVUPu3PDN1xA6+HNObO2O1h1cW1Q+hkF'
    b'wIdcl/Hgp8Ni/klI6G0EqglwZD4T8LCIcYTtCIYM2MlAcbgZrZ5I/ThJT0qL6rbAoj/UdAXdGDqPKNgcck63EPzibrVFZ7ZE'
    b'R0FkRPQsNA6aBvWzquq8zc0RV8iXRPltyt4oHiaEywxpZtP/8ZJTR4IHXSYWA4GqvkhhRChRlWpACVYOiD5IlKKStf2aJtYe'
    b'BjgQw8XOTZOBUuPcvaT2mxN8Rr6g4xFg6XQVXo0aJAH0uz7HtCpM2Pq+r29AEqvcksIHZlPkmuyMaA2whxUIPmhmLQwTr3vr'
    b'yrsToBn//DKjn1JIJ0+LGA7XZ3yszYGp/l18QFHOT45qoIFBP1l+qUQgXAPDFvuiibTWsGSElUfqqBLSJR3SuU4M0J7Rbu0g'
    b'ZP+6OUqbZTVFQbPxrL+HysF+5IbvkeKV01OkjY2tPyGpOkqSaagHJNRt2LAK/NGy8j0i7BINMBwLvSLVsZz3rD2sevtETb9p'
    b'4zXzmoD0HMNvepBMlaJY3pTuiNIgAU6WquU0QmjH3hyxBIcHjtbTJsV0ebruTUTdlsZpiwkxYrg0cEPXSpfXWTkLBeHLti2v'
    b'/9uS6EwyCSEvVNYGzozC4PVSnQ7Fc1039zCOSPX+5D7elRrzcJUQSfZWKSsJ2fl5KsNXNTSASpbQwvlzJ9zLQ7j+V+OVpGRG'
    b'2jJL4MzPlYQv3c1xQodHOg9hQspUJ3zAcR9KEIv+f93rLZx2j5gBqTVlpbe1cewKBiy0mWf9Ipgs5N2rzfx5PzBZz586zZdw'
    b'+fDkufP1dIVrm7VcY5STuZFRDP2YM4AGH/BjS9GxqxCruIOc7rvi8KrQ2cnlKSQa772jroH684Fi0OpcUgUeS++h6/ieXIwj'
    b'fUDYNVNf0K7TrO64L3MJj6sDjCrinmZ+NbDGeRY4r2AHM+m+2TQDuyMUcEh6cf9kcfDCFC+PpKsVrBvE3WbuxUivfCUBYdMl'
    b'uNp5DlPn9oYMKhM/zW7r9STm14YW1sb1sihZLjCwf/tQWKNVw8qMMa9oCCz5toODAg7YgoNX5j791xao2zmgKqtUF9prf9O0'
    b'T/EmD7TtW2jICXSs/fQUHF1OsJ2f9sV/lns7gwxwJZRbx50AXvoXrq9c23r8WPf+CBlfFy6rUbsRbhCLskrQJ3JENA9fNI57'
    b'us6UKoFxoFKhnR39rj/0aBj28+H7hAxCq3Vi3cNDlmFEEAyfwXmvMiljFhLCW3Y30EhqimJ4EJn9Zh6x7P1lBLkxLEKX8Y9G'
    b'4twNRDoar8dbCL1PeCA8hlXFuNUHJmC4iUiHwWP/am5JmEtrw3QM9U1yt3MDvWhV+Nn4w31xCWJb/pYdvQgS5Tn9z/lhBEpg'
    b'YRo5CbD3HCqyzlvSbQl4um1ZE/no5iI4ZnIh11FcxUUyz6Ln5wkkYg8/3aNN7ETcJWgAUqnaG6Fum2vwd4zw1n0l778Hh6py'
    b'2hVZjzG5oHs/6LWtPFWFz9+yC3Afapcn9i9UkK9Ibh2WkPtXwKH0vXYOZADvffyt9yU5+fiTrVJJomZE73kRbsR0rQhU9WXJ'
    b'yv1wVI3bkUlVMA9q+BldwqrjAHbeoUp1KpydtIcYYIOqbQU0sdpEOqB2WqssbGxIJKlLvQefwhWBFZ4y5C2ym9aAgZfH4UIt'
    b'VEOXAHVU8sgTkmihKf5efBLmh4h6lCk0Fc5ivx9D67pgAGPIr1clx1P14M8r1MenMV/wRRSEetXWHlUXg13wr/rZMYxf3SBp'
    b'9fsjJq8jj03WZUSMvZxpwoYWQZ+oBffxveRUxeZZrd8jfe/0HQCLbWfbU8uYvHY8pUtSYJwvkj9Bh1FwHBMOw0EWSWCOZVrT'
    b'PrX2lEia1ZdxJNtcoV91PpQawYwGf45/63uRjCGGxYRg09/x7g1NzEuRwTLLg21KXZ6GdmjexO1AKxeZcEyRcEhDDcjCo3/C'
    b'BHBEwe1DXXIhtj9HrxeC2z2iRQ9USKPNAb//8Xb1l5cYaFL5n82IdtCSH9XuiArrqXvRlrNP7ZKUqEl5XdkaIOJQOYpzq7F2'
    b'8NLgcAssa4ktLWEPXEQRYXGItpaJs5OtTTylDM83d/1VMVubbmervEob16MEk9RAHCspkf+iXG7NjsJvM+IdIxkdstxD7+gv'
    b'VnIEsB548lPoUz2+ncIPFkuNQy0fP9sP3NLKDYz6bp6OYIZZVQobXQ5as0pMa9TzQeIDmJqVBmARqKjgmMOV4N1UgcJiZcIv'
    b'N4AaX+/giFxyn62Zg8zxUf6RRgGe0dBKJSCk3WrYgjwEl8j9d007NB7jsQtzBJK70dis357Jznn9XRvniJ1S+oIfm5xfw4LO'
    b'9QNq3QaC9R552WW7CoiL52TPby7ifgHQWOeNKaANAuvEFvbYJTS0vcp6BtJvz3GR9cvx/0IWAMhvTUYV/fcO4QwC7qfSf4vJ'
    b'ChSvoCcaVorV+10MQ2HEgXgREcZ8YqoFNm1+nn761n7BS2gyYitLpR74VrY57rSTGioSmvlBMqmD1lL0pISa/vodfOzcvfF8'
    b'TY5e8HnmbrzzAjJeoqxYo6SlkW167lAGJgFazeR9sKTRE0G6kNKdjjivwo8fICWtpyWuh7kDKUmlm9L9zDTknKgOduSrYBYk'
    b'XuXj8IbM3zQUXK1miltIPk4Ldp0GoCy16j858xUyPtH+0rUAS7LXxSHSEm5GIPJciHFKovwCg3YAc0bgYnZnSaGgvhO8HK1g'
    b'nBPlqTelIvcTBYPCSw5UnJMeqNJXeWj9zF14EjMC2/w/IVKKWfyxz3eLqwmXeAGZ8smmB43ilSvNpnB80zdW1RPneNt6ybHN'
    b'5C2KSJs4SB9K0M+TzZTHVWRjoEvu/6LWAP+SAX0FTilI8pirEQK1kf8JFT9a6FpXrN0k8ptYrEY1Rk2RlXGX6mpArLeVUs4D'
    b'Q6xVktaykBJ91flwQa7IhXKQgldjCTcQ0n8gYPqU5yRZZhxixEBsQ1BpMu8LJySoS5/nnmlCfgNI/mu1lASPq2dm7xSnnk5/'
    b'iB5W5TTdPeJEHEvPJPB6E3gTPSTpwB1MyBweZSjGuA3lHWcBe2zoq9J41Gcd0TJsltAvrQ8nadI19r4Pc5ke85Gue0ilZB4x'
    b'YAZrjZmzrd3ghKZgwitMeQKWmyYgWnhQAKFc33BwakEA7CAJlfQjikNgZPUrZOpc0m6Saa/IpFd8knL/JGJGUXRZqh5EFzmB'
    b'6R4Hi5VcyR0ajP04MJt//uUdk2NR0GL4F1pbjgVCig1A9gz5Yb8kl091p4wfqLgMSlap1rAlr5l+H/4R4ncbVKujlNWmGdu3'
    b'b1X/v0O46xfB+SduojZjLDXteGEJ4BfdRC3o+V2ViE5HWemspsYgROdoDq4hxx3GfRYfnryvUM97Cohbbl4lUiONkKergaai'
    b'q18LpNVwtob07HmHaU7RnCQ213b9i3Gb3r/2Kqi31BPAIwLRv4HJ1qDOgqhaQtkWV5yZ3YRyows/qyb91hmLLNNPmrTCQvdr'
    b'FIVuMXPSCSHEPT/IInoBFd0xtyva4syhBCDpZb6e/nm7/J10OLdidibIvX6AqZzKlSF349OWkPJ9d8V5pbkst5Tgm/UL31ZB'
    b'Uu/2gSOYDM/W9fuxQT9hOHY+V3CU3QbEB9j6VSeU9TyCsvk6oGZyESEASIkAnjdj8PIeaR6N65DfSLZ+UszcgQzh3mXclmTJ'
    b'fIcQWVjBYUUOBeJFLygkrfC8SHUP72fI0CSkW7hH6CxETAUdoBho+BH/GVGOCRlw0NXsoMlz5pLnZL5hXQ+SUY6/lSTjNVdS'
    b'tBVgeiKrHD+XnaBpaLWBim+n/Kn23lVXCBZb/qOXXjdARFellxX1nLI8Ms1dH5erM0fobpZfLYCYeq/npw3t6+3DLgUEQLHK'
    b'cRzHUK68O/649KW32Hv7iAKZ3TnsUJxqYviY3JfbD1tHaO8Zo8vAxyPglcL939GxLJ3dGRNMYt9SgxBkfYbMZy9493rznOLs'
    b'IT+SCn+PuRu8gAJdXItoeSVCtY54TLuFHUmRpu075hXrusP5Rw8Xm3fVNHOmYPtSjmvMoDyvnqqDDh0OndN+v6YxbO5gH6mA'
    b'JgXq//v6G9vOldt3KpaeON98+d8iOj0azXCRgdDxjUzKjvxdNqQw96lqJl0FCnKqFKaQR2ZOkqAuj+Spwroz9uovNUlLt9DN'
    b'SyXeBluIw4bVi5k4AFdvHEeO66PZqfPXmWVOpwmJh59qTG2OJv2b4NQMjgn9BCCD6kvOTQlzxG53pOzOt3ud6BCTKU4RmKX8'
    b'RZSN6FvxthaUzFxWWLxln5icbm906Apj5k1JL6ZrWhlSqZEWCTAT8VqguVdiNv1mVm9ItvbvskZMXBlIa57qGDAkHGyXMoxc'
    b'HQtS4uVp+iZW2nP94rRSMHe8flnDzc11elLA4CiDIThB4QKfK4Ghn27BwiishQYYEbCiN01GAAZUO8zgxo6vcVokX4kO4Nn4'
    b'53IOLnAmLRW01fr+WvoXccoyL/x/m78r/m0V1OoQfyuS6VDysQStKy9o9XcZ898zT+OwWCTC+AEhsjwM8h5aTP4l+IuNs++S'
    b'giHzcDeAQyTMKlWpIMz5EIMJ4cDYnq9zoFaJkoJc4Gekq9F0VsmmtVHglGyr0DicW/STix9nGbhBriPqH+KQVSreordo1rPL'
    b'pnTApEEEZbtsKGNXDXa+OQoZN+179skv9HCKWjbbmEtFlA2Av6W3puDCY6e9IEOFuuVFv6l6PzrQKEGAh7V6Skq46yN8qrbR'
    b'c9ARQ4Jfd7/yuudpUbjMTLnu+/+ZxEzsapnKMdQAHAWaF5iNEjwkG5pjUvAeJULOHouK3xT+74+M/jFytByo8Pikf5zwII2p'
    b'JLsnJziuP8pP0pa9LBDooTPSdH15BlaW/7W8tJ4wkN826VlOOPi4ujHkjMPd9aSbjXjbAVvDotzHRKhYtbwF+oUA60BDF5MN'
    b'Bo0QePSNccVf+zEWV5KM8M3vJivrDkdKYIr8rr8FSeDyj2FoiX0dm1G0b3u5DZEsqLnyyaaotrqCCc4cvhxdNILZj2IHV6Sq'
    b'm81DRIkyfFdf82LENawLLZPhYXwk0Wwcoqq364esCENdMEhfOQAt5Mc+HcJeTBLQZtUC+onvxL5VYEDJT855JDssOxMnoRdB'
    b'tnMMuwfAmPf6BTDgm7HgVdBfMThXbArtBTtcT163KuyVqLJ4UHu/1+iwj/7sqXWEBreOQ7NeP0JQT+cBjA0mwP8TJX0g4VL8'
    b'V3IwDZ7PeffLmLaTe6EtGGjvUMoaCE+Vmb2TdLR5gAobHU/mkpqd/9YyNdetfLBeZ82B3gYrSkXwqthxahcqnzuskGM3iF4K'
    b'iqodjp9t4MVbVweGcjMSlLp6i6wYLEQtEY+BgTQqD9TWDM82TiIuQo+0uZ2Xy7FGdrZZ6BMWZelpfcHWjTgNJb1KHETRgWW6'
    b'626lMQvEu4qzP7SH2GY4iyWdaBbAfLIIzoRNOuJOZuFww8AQwaMBJ4OyApoop5h+kzTCFonyGN6G16K7hLhp3JcPPeP5vSY0'
    b'1o+GPbkGJPi2DEBwMdaoz1mdQUp22Llb0NtU9iCujmWSIRkvg6q7gekiaqvluMBCX1PnAdIhBDwMO4YdPI/jqaqJOJ38KRUc'
    b'O3WiX/0upB3sObjPJnjnwMGwM0o0cdl4smAWXHixmeonaA3to6gpEsUfn3qBHz4VwhYev7XRs6pXK0cqJxmOY9VVigZNCFa3'
    b'kIY5WT3BDsX4ZKt5bUbco/vhGbJKNP2tb5NZkJiXNXXXjnsCFtwnjrckYKLZFQwgjxPCyrr5RxCZM/6UmcqSK11tL+23S7zn'
    b'g9fM4EI/jpnCUvupprDpfwUlBqiAl2Aow6WUQ9CcoQ8a2pWqBx1cyOsh5TH4puPQlGty3NMzMyHAm5OGJJHV8n7o/mtvqr2l'
    b'S2gxA2DLya8xkMVXxHtUXs73dbFrAECBTDtTWVi0FD1ncOLG2SynkzbGHklpWHbvRS6ukThWqTRePNpFtjfdIt9HX3wqS8U+'
    b'acQ/PnRYRMbrDE3tMWpyTffxqDywZ4g8ByA4wJiIsy6J6we1wGOm4wKLjQOqpoivX+BwlS51wwcKbCAcjwqgE2TN/PLpK2vW'
    b'x00D7slOV1FwqusCTUCE0Hjzpz0eFPgctvR8ci50Bj7JO7T8EUii8M6ck5mWOJ9G0gnLCCL3AiHiEqEw7Xw+50TkgNU8d0tI'
    b'ozI+oMLq4sfRZgCGyhAXi49d+IUHZtLnseJ5H6yiX8RKb+xv1Np1jEyEgMYI/QpPcW5WF1fRslWd3Nu9a0hdKuZUY2F+t1L7'
    b'rjfHhA1g071rwKT7LURKap7/XFiNkY0ac62KSUf1S8sH+D3GUk5X3CKi8oLmMLYYrzRPv20CwlttBT71pm5TKJxL7FP/FFmO'
    b'i/PqmXC2Nm3AevLtBwZDyOkl1KyhOeHWyQuFqED+kL4Gw1upMHqc7/HSnhoDVp/iJ42s9AJYPtuQgd/dNVAOB4f5lbFd9mK+'
    b'K63bRJLidudxZ7/ZmswYXEiUUGRQ6uSdzJOZ1OdamqsCXdN3tcRfGIqSEdBPhD76ibuHogtRTDy1IMfSpDOgTZ5BsPgk0CM3'
    b'LX+R2fu8eBUa0KAeV17GjqICaVdkscyj+0kWAk470hPszUtgOYbFWxBwNpWx+artWa8Wz5aXi9VmbA368o1bcmj+O+FDbDUm'
    b'1HY+zRu+u7O2pmknZDD6jbVPhhvcOKYGZdHRSl+ovuqgMdJoSL1kDcvDEaxtajGlWPkmo08MPYGNQyvcilz6YUWTJGSiBSyu'
    b'tAdqlUrBJPGOHsIpNNO62zfgySIvJyAtsqMiDnsarsJd8vWqvk7XwGQsMR96yadx0TofkUdOgCShEGCDRyunKhWMy+13idGK'
    b'/dL04tj2o2OvIMXzEXYnPHntpNaAyJg2Vcl2A1C4SdNepah814BlhHZjM6DDAAQFcm9HTfbuZ7UYgd1rR+yoHfIiiOMO+mu8'
    b'JNZEH8tgPgXxTkK2MKBubVxkJ+oyWETNzhaXhBP7ZoRVisnWVq2j1atANpT3Uo54AJzPBGycZ08MpG8v0d+sqDchVlDu82A7'
    b'hoOt8lkZFwcor1yb8LiBl+D3gu9DQD2WVctLn47M5ZfZAn8UUPcO6qyfLuWtN2jj4WnqR1qSnMsmVVWoWse+kdl/rlx7QSeM'
    b'm0t2W5CWnvvXAB0jcHV/RPyXbr1YTWwGZ5ul1uQNe4g0o0FsH0OkojBzvFIHayHvR59VI+CT1R4J9/dT6nexwE1w4Fvqj0OH'
    b'al4zGOR51sf0BHvlqoEnIY+qfUXuDxL10lJvC748MIJTZemUoWAxlquWfOdHDPOc4yQi6YYsy20QLJgtOxu5HkwkG4nzKwDa'
    b'x3RAthzmdQ0jy7e0jIYShSt8enzvytEVhq9j/4QEbbzJCSH2UvfrKR533ZyGvZlJQgsL2oCt4SqTiVHGn6cXxBKXZbc4kGH4'
    b'8YR8WPYe9FdthoubUAhZznkMnhPlEms++RkN2GduB3j2vnET4vqXgEVv1j+DzJukSyv66OGKK/9iMpKmGnaquUG2ftgePRL5'
    b'SSm3/VoygTw6yAo4pMbUOACLuhfDRH/rHbCDViCqhdJwJA8KhFLIqB7xJ590m2D50ZGfSpiRyWKv6X9Ck552PyRV7cvbRbKq'
    b'hNghD4JaYbXspAJoPGhytVFazfadpRGsEJ9z3CSkqXl/DxTKiRNFfgYydetLvt11WmEeRi987ICGnonewFFK5Bligkg1Y0Dh'
    b'uUatWMR8/nci2QA+ZrJN1ONgS7jkm7fgYvN4MHT39YV8jbuUKbQO6mOfuSvvCUkSe3JzW5p3mvDOiY/VYHgtWU8aPw7tFsi6'
    b'rIyLZIPpnzz2+F4kay464b+Yq850QVZJ1/Dd8miT9d8GDn8qb5glj4cv6gd4Jh66URtv1qHyGV7/EjNvW6pmmV+iC3pV6kMf'
    b'dnI2uBbDaId78ImG7DN7/sUtrQI5oe9JzGtpIBNKQMV+xzmNob9JwEcqb75p86fVDgPIvdj3Qzv0VvuIDKHOINZCLnNaF25C'
    b'16t/pmSQllY7wlJTP3UxDjJyAPqt8lriySdx7oJJmowvJ8hDc9kzvHOVBXpe1VpzIUaLzfyuAV5ZAlmvZPOoMf3tYe8kCKqh'
    b'hJO5LyhYcbm65na0rwp8XIOqocf66R3IU1vWr4v8neXpAQtEpZteioBk3TrYmgtmwJFB2TOm5ZhWFpO1F7I7YFEENAbYsX1R'
    b'3anob/DOFDQ3nJCbDFh45Yv7IYcZtsXZO0FkeMDrI3ng6lJn0hUyQhR3A2fioqt16ZruLeHA+qnMfYVcdjmkjyRMeGk8FumR'
    b'td3yXQ74PDHF5zJno6jU9fiFKdpxc/3RwdHkSG8OiPQYDoKJgvqR0A9qiVnH1KgyyoO3HSCAFTPHnyjfpzzyxy0BRYVijeR+'
    b'pQXE5DRSsHY8XK2fjGtYOCHCMBg6tk6u/5BHa3hWynD7x/wHhs5n6Ga17U+93cpS2ytszQul76uEwdqe7V03bwibO+chZoGa'
    b'Xe7IFaoo7aK9kz4BWyonUSV5kSB/wYuvujmtzYe1Y1ZvhAmiCx+j4FWGqF7bCiYzDyYowrmOPgo+66jCgLPKMfHRD/PrcMyc'
    b'zM7xu6nefkZbmG+qGydTv0B46DV/ftxAYZJhZkJY8/PePyllrRNMCgJPvOluUfkj3799K3oe2Pj3UUB1Rb60ToW+HgkCpz40'
    b'wta1e+9yx19tjyg//5afFk7Z0eAt7JuAV6ef2p44U2GD892lpaP8c+XQekXuHKuBw5n0F0OWNIuB/tQsnRu/uVIb9SC/eM3+'
    b'/yhf2I5c7f+CpiY/285jtGG8vFusftBJdiveb+B7+Pb4BBcTu38pUp3GzV1DtPjR5MqexIIxLr4+lM9WGXbRJfly5mbt8KWY'
    b'JzJx3Hj5P+ws2FrUdQGpr12Wj1uQBoZKd3qQWWdoA8PgR1Y2wXu0ChKd546teBkcUWBmbQ//NZRfy/fyfnrhBlDE/629Gosz'
    b'NZjlNfajI6H9pRMgNRf4GWRKNbvrJjL1aQIUofTR33IZbUxeNT9/kMA9ba81yzopUQl2foUaWZu+VFcq85hJzolwH0mnnzgR'
    b'7rEPk1k1/Qr9eKOmHyrI2KocuWYp1w+LsjATx8NYsc/we6smD6X3cK9t0OzCTtR4LX8MsfAlcPpApGbOFvLFfD3h4WW0Ofqk'
    b'hyK+J958IDjZ4FhqAYK+EzMc7n9NK+QPEbU8bcZBq667j+v483Nsm1mizJVBAKyKHWx2so5gnhyxUd9arSs0pbF+0DkMyUY6'
    b'KaREWbaWtFIxk+VAnzhJ2VDYUD7HKvG4h00k1iAS7CgFedCTDMuAfTruRXiDc7yysnLbtH3lIudDqFBIS2xfpXIzs/Zz5fPA'
    b'cutMb0WI/FTbMueZNq7FG+bIuBH/yyf5mLEWGkB9mCO7NVT4D3WG8Z7qCBoKg6j/uhmIweJL3i/SybEv01F1NEMWKhkYUYIY'
    b'GYkkw0SbUXxlOUQ0D9gSquvdneSeL7+GA2y0h8KqUFpxdGLPgtqUkUA710tQcYSGvA3xhK8jgoeuyQ6NZnFb6yGUYxXjTpVP'
    b'zXWBX9IeBjZcio85h6ICJSCVWE5vP+5Z/Z4L+oujsedmwug9HKBoulaCVcZExYPnMcvm6TtHmv9Hv2+fmPD9Zv1wYHIllJVk'
    b'QGFkJGYdoVkFJrBQu4WqoA6GD//Mw7u27EXHmaPHOJwL9TFZzO7wpHoRlSqnPsoGsuZ1DXeW284ga2fv2nvdgsDYgQIXekov'
    b'2DAanepp7iIYclVYWOrMclAIoCeZfCOFoLqeh8lyfMid0QpDaVVRld0zTLrAvv2/gYuR434GSQqkiHeglt9+MOAnlGQ7D84c'
    b'N79gh4EJfUt3NZSmmGwgoHa14by10J62Ot8SHtRo0ds0O/kiTmysLu6SX1AgZtFPM4InGx0ODrTwreCA3+3M2EI6Tmnn2w6t'
    b'EW6xnFAFS/EHCnCvivjrAksq1vBPwurXSTvdwrRg9McTcI5lE0oQjxTl8zDbcQ73C/f5z9QyfPO9MzQnMNp4kn6Q64xPukSb'
    b'X76at6l340UyO6C1FJJSg8wOtgJDFsF2RXNDzM2bZSJYOquf1L4HkruV4EykoH87lKa6oQjoWGipo2ezJUEUqSH1ZUEXMis6'
    b'YE/8Vxq9bvPKwnEl2L17KFINMOuVXFn5zDPeASYvf63ddGuopYy5s8+jOptV1dP+Oo3FHP7xhcvIJ+6hAI084Q81FfCLpJOE'
    b'Fs4NnBMfUJSe9IazVaG9VItwuuQPJzUVP7uOWjf4Tf8f37avEJlYRrVyQMm4GbOsCN9uQQzgUIvpo/s+FLo1cFAvU34u5Ihw'
    b'QxJswde8jguXelBRXcmjE/bSGZmkKHyKG4ZaH8XhASPtArrfGDqPytB0HZyWiU2HRvHWqe9WS8fVcGC4HtdwrfQBKXAgQ8WI'
    b'42zOcWOH0drizSSxjzhe8By5wuM6RImePxDVmWzxEMm7Gcdbeqnnpy0hFMbINYqzWRYlbmr3OaD+53sL0MCRSWmQdrxqF0yf'
    b'fDLLhEMtLqPt0YRRAV8/31aazWycC/fpwlyPmqorRrhfFN0Cfk9rnE9znLJIfhKrBgDYH8aNb2ymFzjCRqk0kLH/yf6QxHFT'
    b'dfltfEd+WaB0qFKoZTfJRMxDzzEmO2HD3c3a3RrkaW3lsuok6ugM5FD21mPHhUyLg+rYkVUI0bLUf1rCiBDWGnu6WNmMHoEO'
    b'B4Twha24iJH38QU5r+s/MLYphg4mFxUXDvNYDIvvQc46rYeKWCNYf0PY2lEhdt/yZE93nTkwVE10W6hPa/MhdJx93dK8eOYP'
    b'2gwdIwaNYjEC2Nw+BZ8DRyn6EzJL3tSyisnSx3mT8fnDg5rVQlVKfuiuIMmdlkZupzm6XI7aTwlpfZTpD3ql6YC3hjCgH7xA'
    b'TvQECRjbjGExHQ5tx/UA5DIgU64j1lnXbDdnwdaYuQQVK0h+s147fX+yMW6jiBBLazrP+K+pV5wN3biV6To9rT9DIkVxFCfX'
    b'sZxWxYzM+B/MVrQhr1YgVYI9xHVpFw/pycdCEA6K6C81eT0l1CAhJTOq4fZIGp9hdD40z2n1fDfKgIKkiSF/xguoA/s8NLa+'
    b'2Q2IZNsb9EBy5ZLPaM1h06TWKU2m8lE6RTSlRJeHNKelzIKLbWQKNaH3yNqc9rgyglAMufdVvpkhaJ+cfF0nT82Qqz/DJmZh'
    b'hT//a9kr6PaRX5rzojYohWlj8Mf/nWlY+mt3si32s0FDXWuQO3a863SXeShhLby4cjBgP8LhgUR0q5m8kvUIo9ygW6jtJK6o'
    b'4wycQF7zNljQeOSePWGqjAtka796cCbNL6DVAkV+lHKxdu81auDCiSOJpjbaTXzm8cqsmws/7pFSWDnohgsZexNvWHojQ6ey'
    b'yDjG0wgP5KgdTn+wnLoourZjLiVbEtTDEPqaRqXoIIKk7P3BD/I5t32fxaV7/mD2Da7lWoO7TrgVFy3uZJL6553XLARnWYn/'
    b'qRzwyqaSmU0GNC9wQf9vlyYoYo3qj9FdEJF2IOzGLb3IodYPUpmYR9KkyUxk50jnwIl12LHifmTSSB96/8TpsbP5+TVTGOPB'
    b'eFIYMtk2Mh7RjHuUNqvhyLXFoWlXrRXVAsZ070mSBO8E5N/G4gHelm159g7xaluZOhnuxzTcykorQTuPR14C5zuwGQUuKEEm'
    b'GSCg0ifQHEsMfWDYULy0zLK4VyR9rnVo2ulor6rruRVyYjXWl93m0nkOk1Y+NGapQnYI3qGbrTaVm4mAHeOoeg3jmntiS/KL'
    b'TBdmvj6cyHLWqgNFkJqBBSWQ+bCmsrjPovOmxYZnhDmhPU5embBIChLS3nUU/d81AtzE8aacBXuO1fpIYckj4VcGK+S6/tS2'
    b'cDCdnMtrq/lTeGFMS/Tt6dyuLg8fqknnG+tVQqtHKG7/KirtV1p/lce1AWjsk9VzNSp+pMml7TmqJlKESKgmSz6iwP6oVSd3'
    b'kRtRux+FgOXgvphklBnAshdexvGO/fnhgHcxV0yfaDDRtEFN0uxE4gXKJKZK/ARjIyppBn5fxEifWayCZQVLQY9uUJGZ7C9o'
    b'c9ycuyVVg3+COnXDStAnZOIUrYvRM70qs+Y9afYy3z6aTYJspS138vJbPSw8bTOrJ976UsKCwotkzorWo2JIhb+IpUYMkd+y'
    b'KY6EBYCyMmE6GQmkwVCFvcXonHC1A9fQ7neSBXGcQiG9WaGM3stRTiDvSk/Dh7gIzSDl7cfb8Tn+ljieaIVt9MiYNB2ZPwbT'
    b'SWdjxHq0PmHalVWe7V06gtZnvQxkdK7GUSugdKM8QfGrgvHS0nGItivfRUSbCrqfsnENPyJn7Tn8U8kGnv6Tj9cZcFviLQXj'
    b'wXtA8tfRymgbDYM71YBQuag9NJwDVjXLZ7azWxEBQuXnQFsREEKkvzlXldQeTiJmHeQH0AoQnmYEUzRcEhfWZUcSMZZ7kbSU'
    b'aX1Yauaw/qDLnLyCzkb7CFaBgO1z8qHbA/IwyeKZUuzUqp9dzqHJMH6YlGg8NzQzR7H1shizwNA7B1yRehePU2McWaUTD/g9'
    b'+r+uFYhppLHecQabMBGDKfQlLvozgABtkqOStSBxJ6mm1OzjABYrhXZYUnBVGu7yC5KsNHclMziBKrssfITe8R6UmGZHpEXP'
    b'V1r8Xgaxgcxo8D4Q5GhvDFA4FsQ4ir6mWhBlpDJlyuMmtDm1yY1WlaVM8fj7SiQKZD2EIQPoCNO3ktAf1d3i5dbzTnFbUB3B'
    b'fI1aZS2ELLFMe9FfmPzu2goqcOKdU6msXKMCndjLOCv8VueHpsO4MG7xGKIg2WrQFjTFLA+7AImFKjL+hCDhgr0f6ga3yC6N'
    b'vhU2Vr3zYCgM8HJ2tWcD+0M327dHs5ZSJZO/mIReC6qz10jkthvUxQSjx5xth9MCt6cSUikfDTE2vxDqPuOfSIAysyE71o4g'
    b'YVNDYVJAQpY8u+kfchHOT5mIPelXdDWrNfPRRVFIH8urEnvjOoNYYTa6NbgnJvqeOJOu6AGMfbzwOE7LkKzPWD4BD5Pop1aw'
    b'GO501fAu/6IthXnZcp75SsFrY3lZMrijhT1gat2QlfPKzxAX1V8vYB5ZpRxrmd0t2LD7n8yiMJaBMiPha3Ro0l8X+WMFh4GN'
    b'KAZ50ptBMgubPsR7Yxbv5Nv/C9ctuREbpWQR7G4hHRbm3wthyie4jrhhhqM29dJy404WxAARC5Orbt/wHYbD/8ZQpspq0vwX'
    b'cBs91mx2GtNHsfveH6CebsMXHu/kwRoHzrBEFKAiyD9s2MLTHs4uH3/dLxrIHUVD7L7n9Yn4eNkGpcW3ckFTsHoKp0qE7wxc'
    b'IAXTy68MJlcguH4XeXU4sHdJA/n8ENXWam+rJEzZZ8Y5DnnFXAxGwA5yo8FCw4UMHaqZab3Qt0AIo3yyxlKB2HwxJfA7piQP'
    b'WItdYgDQGaEJUjkWnsO1dwJYNhAKWSYwyhIz/djbxtM8ZDDxP9QFk3WCzESwi77xEbL71430yCLV2aHFLugnQqeWrKHSi4qA'
    b'VIba27cMOXpKXhhcRLPCLKm5FfV7LOcYm3zBgiUhv0WdQN54a/u8Um2JGQzUZDsqAzecjO43sa4bCyhK4f49dnNuqH+8HcAE'
    b'mTbjm/d/kARDti9G3ZoDqqGsAvxEbo5n/KQmhNdczMshv8ATeK3eR167xgiub+byZdsmRqgOWQBVcXEno1u3VZs5/2jBgq+v'
    b'yS7GzgPeylkxR6xBEZiyE9PTUfeB5otN4hZMfP9O96dJnOT/ZR3Vfj0G6kRH8gCptZdzCMFlDI0zkfn4SWx2D4ejlKW9p4RB'
    b'0aQ9MYv9WGbmsAGjfu2N0Vr8+Deuf99MFTFzzfZ+VbRuK8jqNMPp6ZPN4TFAtMpAHdKsLQE3E+DwDubDX9jk+kZJ+TaXMwdr'
    b'Gd8HWkKgh+CX1HjB9eOv4z0QY/VNTgYuQV95vfuoHBiHNKSbNEm/0y2OHFlbJSdRO5WbBSm5sIHagtAwy98iSzQsHwklWPNY'
    b'BA5V9pD8x/bCHiNL8CS7t/kAlHODcaxEoWOa/Cs0ZBtK4/sX156FVtdvo+ztIR9iC0SzHG6BYf34k6AOs+u2qVCJAg6fW80K'
    b'FiB2cn65hiR7xTc2HlcKsaNCIcX4xfFI/xAHh/vnkGK4W5i0tYwVVBwWez9Wu8+/4S2+pvpowIYerVUPHK8dSEDz2MaqjcQ6'
    b'T07qKiYcnHMVRaRiYnjRlk5hmuC9O8m8Qs4CITuUmfk1y4oYx2Q7d4vgMJdNDWLfpF1ZofYsglA5yqY8ad7AIWwVBXGhm+km'
    b'NcyRWhy0A7d1gxNQOKEqRVfA11WI1YXl9qrsqc6NgFIu03t+CILsqQQqpmd83dAfxgmpuvb723iWMMaxJUSrOZtmYzqEV0cH'
    b'kkXb/CoVWjchKaX9Z6Wfd8HJll92ysnmNnJkd/TX0r+IZaeAMLpe+5ymUOvx2qvHfeFPhITO3zFas/7VX+PhacdlX1+z6P4o'
    b'pcLpIr4BN7bVtYHtMVGwYEPcZjrDIXZf6khFvXKiZvcN1bgsI577vp7QY2rYYakKMmVAoMH28aTwmlncj6TnXgZ89GHtSNC5'
    b'ZdFlpq09gS8PynqGP0r3gvT2meNvBOK8vzz9GxFx+cvNgoHua0diVmqJlX/I6w33XOCFE93Ijjje+GkVsmx8+A3DdhLZA4Km'
    b'5+uYqKWz4fohM/fm3QACJ10aMVCggopM0A37qNC2Y+GT/FlAa87jdQKd4Mm2pSLojbBvpW49XyYUi5+D5oMHghx7tVY3fcCP'
    b'3QNTjADQGiNjj0BCaCNxiGxwjxBQh5kJBvUuEUl1sfSnSnMH2+/VjvLLEu9BO8jzgilOPwnS0M8MXI/vxan28bSe4yiNURrd'
    b'+MyxR5Wly6oU0cDy32VPXyd6JCOuNxslnrMJj/LZEMhQz6cYtQ5A7Ur3wdpQ6aN8e7T2t3fhsP2oKfVpqy2EwG+jUuMzlw/f'
    b'uBQPbhWkTAxQZ8hIa6RgDH4CCLWhg2EoflWCnUW4i3sD7PHJ6u2k2qg9YWF8bt6H8paHtRhEVA1vYD1jkU58etcLEbC5kD5x'
    b'N3mICxzdiFFVi7W/SMvOwrTPK6Xm1OoliGT0ZWe6y6Htp7uU97XCHkGeEmo0oUhBPTrUvIJnkdP3UVNMePn3ccwv6DZOjybD'
    b'EFqJMXZojBZXO3IC3dP/cuMAySgLHWH22M1sGGCDdPl1ztVQUNOx1jjOjH83sp7/JS6jYvXD+lbY8mXEDYjGv/Yict3drCld'
    b'kjGNxphbAefnW+kJnZLAT4AwIPayjgm+V+iSpI+HTKmJYT67rzYrx+LMzN7THef2yOIOAtXWH3pmHVPPrAQuzOv82/gHNitW'
    b'dtCC0E5+jqFbYUo4Bpq8b+7YIQlta62NuN0g5aM8mqhs7XMGavmIkPXww7U2MVJeg6VslueH7z3n+43l4VnfKU6Ee1HU9Y6J'
    b'ejtr8S+HpxymL3m6au5z7B2A/6UmMSNEzb8NZZa4qoDujcl0oPq++7mIRlZkP8ibnweAiQyjucQz0YtaIayr/84xKZCDtEwv'
    b'KOeSpjMG6v6AFXEp2FmjgwezI3EyxhAqaHFvQpb6XY0xu3R7z/x6qx+oG9blREh234CvU66ZPmc7grL4irNz9xqiuuO02dPx'
    b'cFjMLuwQ8Bth7ZCCdmDhv833oCPIMy5L1vudrR8nwXeLzgoY9inZuKxIuubFod5F1TNpddw/hzS8/1/lgp4JaTrIAcaG3nN7'
    b'y3ZVJsi/7LC4xqZmUBwwmmSefNL5qpkvkYzq8q9xTPDsLen9/Y2kSRzQP9Ve2aMHFRQp7PPFbRC0CgL0ncXdkRyF+ZaLVoNe'
    b'H6j4Md1JYAD81QWfsKpfuPXBMlMp4hlbKvTS5NGOZtnOXoArwTwXMS1B4a5WGPwXD5y4vEkzmPyStg02XEhHhqdjmC2N6SR+'
    b'gOtMUzBpvk1bnRgw/U2WdjCh9UwxDoUWGwFsGFS9AyEjpucN/1mMLZxsCjdazDe2iDHTM7CDuk3U2AY+WJJ5XOGCBHwl6CN1'
    b'G1Wo6GwYsSlC7FWnQ+xGHtzkRZF+24ALwO3pwr59Mjqi9un+viZ+NqMHDiZbq/s3Dsqli9P0P9A5yVnWsGYkq6rKV7j9Lw1P'
    b'+90IpRtSG0L+nt9R6ttXJvv1N8HqlGQAk6iQRtyfS8yLKkksJ1Q1/M6w6lQsqAnmw7GCuJXs/plv0H3Jp/HHx24INkRE1Tp7'
    b'u8gYRu0U6uFhL5ey9L1smAuURQ8ohKNuD32Uz3G6tGIYb1ohXb/GHRkl/O4JGta4sfUZuez37jLY1JJ8h4+Zw3jKop8x4Rrs'
    b'0FNVV2Yiw3jXEQzA/i2/uyaXKSLlxzCgMUuTWCN9bdRVwaEkRxaN8rY+1uPD0o0SKGBMAJcyAZHucYZbOfA1qQFkqS3gfLfM'
    b'eZyd3Q8ZqNSGkJjH/nAkUR7LjgQW6AO2pZn0qOwvVALYrIsj18cyEq+WeAIfHtVvZWP4igl3Xqy3U6wQIIKxL4YRQWK3xj2f'
    b'Mlh4VuvuFyz0l2CbN1AkCqlx4EqOqNnfbNAs7yk05RHhZxwiRLOcL/T+t+WqI//1wfxbNajI1Y+Ua3QHwJN8XErqC0FR0yMa'
    b'msCWxUgEEqn0N0QBMvjrk//zNFOjm+xCw/FIsSc7PXQp+r0T1kL/zd9LCdbDcvZzRUOgeO036o3+l/v3UUacRtLA2NF5L64u'
    b'X4bZTPjL/fCgtQffMfltNlKI2vyT4qA0fQIQ39F1IXeOlZQUUx3so+A6Sd5ym4eNhToQNJOuABdtUO0Dd61DmJLWATn1cGpF'
    b'L/E/j0vJBgChwVYKJB64UlNTokmb09FfMMwVYuagXZaFdxcRCt2Kjw6klmAh0EYkfCIM9C5hVsXHPlW9EWFmqRNP07eALO8L'
    b'PQ0hKFnVLZcBMVvbi9/Sl5ZmhDYpSjPjM+F4d22qYLib8CGj80pUu9BxAkbMVlgnTaQnG9nIpUELisylhF0z5OF4ei0c/pv+'
    b'YNSRCKEp65+mjvlxgB1m9tDVzskNkIVop8BtiVNDyg1DN83dKrrKh53T36FUt1AzcH5QS+GKws6pX9TetI3vH2ITcVodfLI1'
    b'ANhUmJJOEs0B75dOAsfWOsT9BnUYlDWqnIvUgSYna5ZXJsKKScgeqddACOEoEbdI2UEbV+v0EeYIqgOwZyEXGvl3C4ubreSq'
    b'96+GERXOYtOfVNCjmEUhFKtv9pQLzfFZDmH/BOdnEWW7XKR6g7xjxkAbJT6XFryO7AM15XVuwyUYvHuB48ByZt1jUBzKBpx2'
    b'ZIbH6G3R89KL6/81Tl0Jc1Ver7OG+1FExndyntb+nKEp8gc1DZtNavM2iep82NIMGo3zwUNtk4jiQkuov4YS1aoCoXkv298c'
    b'lT2FH0F8dVBtpfBSVxpxGOALoSWYdtQ8skryBNdnn0ej9APjGcjHJrpjhpXdxjG3Tms38g9lmjUl5kXwT3XmHU769FkciiPE'
    b'Do7FCMvQu6OTTmBDVlYF2G1AfbySYBeyyuCRY2z1MlpPOpS1SLPzu3fAaZrZHgYAqkdFzQ1wGf5OLb5ZWyt7XPcFBhyqQZbM'
    b'0WvYLIMmHXMQIePXs0cK0IBDHhWWyDVe1ICpqFKRieJTDsAb8p7qib6EOuTxRuUFji6txqE0WaOA8R8oaJO4bzbe63c6VSeO'
    b'0/QyI9Xds1NJGgrSC9e9/ezXuxD0SqEs37yQaMvT0TgDzH8x/BMIIqZHjpuL+Ms4qedWgB4ub1t3RR6LMze1D/v4lim3V2Pa'
    b'uN8cqk3N5fbIX7UM2oitvwars5RdUsl3o8rAC6d+0phuussJvqR6Cfu2lGIG0eH9ofJUB2n66x4+tFik6685QzbLMbrYfcOD'
    b'axQySR2gCX1pTeB4aiDv/uBPjS4pa5IZ6v6/kTEdDN2BXnzh8icR8CVoLGg5MKMoyC9TxRG20rtSB1iCp/gQa+YRnc622VS+'
    b'dFdYmXHddnGhsz2EmmShEV+CouLWYWTbr1xsHafdaTeCgc+5fnpH2K/PVtMegMlpk35tU3hEkIX4EFjP7b1NXMk2/S5bMmdo'
    b'rdedCmMYYeXacFX4C2FegKcw5XydHhsqRR7n3J9xaZg90zoj1SZrZ12HEcG4Q9ViII2sLGSB8xDaPcSolYMiqOGB/Im1ES9v'
    b'rgEDA2kHTzsbJfeGCCR5nePrlpnrceixGTmiNZ7XAnS6+3wFCfEXBROXuuu6YQFITftu0WGXQTd4UDrxO6JuRpN6Emi4UmXQ'
    b'5OKATyNL415crndV2KkfC+J0x4Ar+tV21APK1jPmOrT1LF3YTK7sckCXphREvgiaYWz9gbKiMrUQZtPTyys/mkuGiUTxmy49'
    b'IjsiORXf1zrHz4eMgt6YfdJASGi0JM9xOwbxOZyw29J8kWnYRx0PR9imtobm2kjhhaglWnfQYVpf62wiuhBN6tfwc8ksKreA'
    b'whe38hu4/MVGKYMANqIGalqhanLfJ4QFafyG0vFucctlHAcCHwsVsu+j5e/RVAUZLbPzdEUJNZDQjRGTW/h7FiRXh9pauZj/'
    b'sNgABZwLqqbdXImoZpX/KJCBlCwejfWE+Ca7g2Gf5BIqLh7UOnOfmDVx76dNWBn9K/2TfIcWmUKNiz41YwVzhUrTLN/Yi5si'
    b'nYWBU2BjsMgA4tZ8KstR3KJGhkazKpiY1UMW3nIFQYA8q/vtzOI+9fsNT7VtVEJslKZkk9pANwRRAwkfoYYLKwbJOyMW9N4F'
    b'L/V1s3UgQ+uksXfx88HckyWuf2uIUpw8MpbyltFy+LVm42zgXlhJ/12FT79zhTOpCuXWENiazTdOeCoN73ujbcaxoOjbwGUk'
    b'ytqAY6twQxNM4oiyGZvX0H8e8zUpA6pJxMgXvMqLiCe4H44CgD5Ig6JWddkLMscL22MvGx6HYXKdnSy+zu79EB64w+cf+9Ym'
    b'kAp24r1MIEtQsHY4xHNDLlQ0Ezma69RZpkqcF5Wyqoox6lAIW6R1h5EQbCgEstvAyg5m9zn4rBLhMWCcoDKhhw1X4Q3Pck20'
    b'pI3lkf5QHvP87eZYtFQLCr7o8OxhLhatkFDqeQPF0e3o4nUFe65DLFu5hGUkP+A5ChKKIRsuh+3yKHmB6O5cPrEdwuNMQLe+'
    b'iEorHox7YGd7N3YqUIvzUuiQSKIt/uD6tMLR+QfhUVrUZ7bJ9zkrwAPgVEI5s2gSAYizFlTG2QC0/n998tbUbFllK+YCuqJz'
    b'zTqnoDZJPyWxlizsB17kEBmI0ZWNL4SHreinfMR3eAaWAQ3copLzPLqBfsbq3PqQB+l0m9UguGzQ3nNojtjfSUr0d7iqxMBi'
    b'brgqXQ3ecMBekzsys8QP/GcdQHbiT2EgMYBbdsGGShg+c3cUoZ/oYcvD4En1YDKSuOvTVgSbLtFNZeMjUxg87n/+TURnaEMf'
    b'gIYKZVlRCXMuyxPXcW3KWSp+QgR23Vvuxfhzl+1GUJJbMsiB5COo+bLRLzztcLmQGwGwkc147993soLqv+g8n1xwvSAtNGNz'
    b'C0TVjc0Qhry2t2NURv10Uf8/Wm13YSW6Fvxk3BRofRvMVMa3mLowd7LMDmFhwe2ocpVe5+SUS6BTd1bx9M04lDACPQzOx4mT'
    b'WmJkn5mF1WYKskWpvyOZ4To1QoDZdqCv2+oS5yoYe6fsuoEmqg4OnLPH/JQR2hy5LKrhHRYi7YaqYznE3YnFXaXodqGf1w9O'
    b'2yzd8v4N46E8yk7K8YRs3IqMuLNYTL9PpJ+pT51uAgHV2CUcWVzIFiOi9WubkfVp4etluywfEczL0TH8ZbFRfm2L3yH56Z+r'
    b'l+glEy1L74+RaZ4+BbBiMjDuNUW4MZus75b3hKWg/2yLbv+fDXN4MLV2M0tqzSGUDPf4EJSchU7GVL0adfh00ctZYu2l68gX'
    b'+fldfPVbbhtoCvyyMxaJlIKn1eVQt56MGltWjnMpldZxzhpHHSlwFRZTf2mFb9FFgE1wxuTKTQwzqR060lq37rwpEIuL6XCE'
    b'8nAy4bQ9AYXdneRXLLYXsEBrvUs69IC1e2VuXjeGz7O6bLzD0vx+socCKWzpzvOzBsmulzPrc2M96z4fjXC51d+eyiOdXqJc'
    b'KngRHxLoCI00f5Eqk4fY0QeJ1Y/+RSzoz1P6zMe8zaaTipZaRcaHIvGlcBZ2O469c3SfbVPtvzrmyR0aHbvGO2Ro3d25MeuE'
    b'm6ZaJeTcNY7V0NG0FMAZEKf+vAC/UnwCFKbn98dNzrnb0Pj+1rRC+an99ghGrFApiHYxeMfCJdeEBYhp3s/u7nZfMNvnLgfp'
    b'ggTAjM1Xa36baBcGUI0UFW3vzxT+Tylh3Xp7G63VwlOG+M65fYL/G/WAo4tTjmzDH4FmWrM6wxBRDTTVkhuo1SldyK4ZSGpR'
    b'SmEERV9SqMlNukvD5c7uUXNP4N1fTGJffyxkOgKt4tPRaH+iW6bFYvKmHjTyVVjIAJCBgy40x0/X20v6B9Ru7zu3qonC6o//'
    b'AJbPJquDVXskXBa5uH9OSQMJinAj6lgBrK9d09Z3/gvcrLf5NuoTSy/JEVsLvR7HW3122o3DpC7rgcPAxDHOhm2xq+koX0UN'
    b'prhW67YOBn/pfI05ovcicQHMWTMtb4Lxx2qTWnYJOXc0NUpYuib+FOEYAfvi9RIWhbQ0Ol3VQvGIs/5eXISLKNSqTAukAaWZ'
    b'w3uzcL8gSMtpQNKwnSb2Ntnh6TQwH1XfajKg2Qg9pI0JhWP2jxBmORCDHHJbDKBnlrnwCxMdfQ9Ut8NYShEZrPCX90pQoUNE'
    b'LsRCIYwcLVlUoouicB+gGYjcORLgF5BoyMQRPuedUdIJbhCMLZyy8DK2b+yz/qwY4IvcC473/ggSjtXPYOqdK4A/gUAS+wOz'
    b'arPywscSsg00odkDRJtTy41TtWHkjGU4NhEbeGXL0HySRhozARKvTuWtDtJuiSnK6oRU6hZn5DVOzdfLq+K6Yp8RlafRx73F'
    b'xU8QMyFH5C2vQYlpuaZSNLmvCIyhWgAcOdan5dC36lbgRfGDkOSeGErvAiduHsDzJ0Y+b/blsgbSlY4Xx4KPLSqv4y9wvzn1'
    b'5RxwdPUbGzw8el0TKRNo5scaa64cVbmBG5qOQ4g5mQ5ncapTHgL2Kl3Ym6OWfoPQArk89RS/xfSusfFpdLn1oJmrDy8esxhX'
    b'dN++8ZW1h1uwgyNBlLgAW9s1JiysApSqdoXGP0N+eSvZHYHroe6kcC2wtMSR0b9TUJFr6TN611wY0lbY9jQe7B/hf7yRbBdR'
    b'hRWHygZEo/2sl5E01Mk3+rLw62yt6ikWAyVLzTInas0EBN3/3/oVWxrddsYFUmn4AEIv9kriSdbShqXaQZ5RrBe4ssHlNrHN'
    b'QqmqQghh7IabS6c9xEdSF8PTRBV6kYJQg9A1WRH2F/unSRLuW0wKRLSI0P6E5Xwj5fQ1FMgWogSgDo665IonWf3URfcwYdH5'
    b'g8KGu4Qbrq6/UDmMurQd8Dae3j+QRwIp2/W+DAfuEEeSuaTAgdWeBSN0iufQSeSDCUjD0KHHYgylsifYkg7+UPN8cVzQML0M'
    b'Kg18Sot7tU3PKdoI0qrUK5YKETzxZTqR1VxUV94uH/uOe340Ect6K+JM8gmIInx68xAkHFcripBgRq2PTRWMNHW+xkeARdT2'
    b'wvFh1pjNjqwxglc/cn8ANCZBPVxaVB28s3bkkFK39Fs00lsttL4NU1RJFVjJWhhwWBqxtwqpYMq9qWWHd9oH3xgURkzOI21K'
    b'gX77g5Z4juLXEJjdKVQH6L1Ze83mLV7CKFi/RMIWgkdUr+xAHCRGrE7SP9euy0tzpwAzoLvSnkMlm25VhubPy3b9OLLzr8cS'
    b'gqjkWj9doPYUoGtMcStKXaQPsRIAbaw1LUMxQ3k1bVtTe9BSrm1I1yJ507QLHuilsd0Ovw6ETaweSCeGxng+fTM4ePzdecIo'
    b'zU+Z0WyY59/nNIeJv9Yg94WyZDHRu8jneD2HXxazpZPHQQ1ISDcYbJm3oHBpnedQnTe3fvETEsqyAFU4uu5gVxP3mXcK+829'
    b'IdeEv8rgjGEcmNz7r2me4YMUE+jmEds2zLOgk9psW6J2CdtXbGwxhueTKcD1XGkEcihZVby67pZtX+Dt9g1TOX51GvonFVqO'
    b'10qFLrNcnzVhCTIE2E+Zwus6bx5WrXtnL6axRDXWWguhY2DRi2z4q75ySrE4R2tYQpqzq2+DQSTTZDiAaERr9D3UamDSWFHH'
    b'ZRn2N9B3ci45avcwQKLenobgvG5UYCGw8HqI3U2XfMWlPEZUDWbKo4zmGxpl1QyUCv5yI2mdTzKgCECUOLauPgstdHnU9Uha'
    b'9sQb7WmuezARr8rVBraNxYgt4GwOJMzxqE5CfKwA/PPEOSEVjSM0AOnKqU0Gw+v40GV2TmILWaO+Zm3WmWk8N/DZNugssCDH'
    b'uCr2vGb9MA8E7UXs45oCP6qmOqfChLV+YuyC02mRodBWD7Xgs4R1tADenNorgfy8mngCr42BhdKHNu3f3n7xruX7N1JPa2jx'
    b'lU1Bjwu+I7Sei0BX/5TiaNCGcNLUzpeHZYiUe2vZoJA7aPlujD61dmxtIHtGpjQis453Zbz5ijpxd/bfc0dPs2Ba9wHLgpn3'
    b'KiBA4nBSaMXWpu5UwzAy9b4AAPeDE6zvInDsKS3IjxNVK3YCX49u5avEhslVFd2HCr2RSjM5st5stFXPLWThcEbRjyNPFZc9'
    b'IYnq+QBwa6ssG4LfCsD2E0w3u0KxM57lUxv5xJb6xHf1uYcUuiGOapLXYoa6iwk0xkTxsejo/J8huy1AwGUx7t3Ms4nbX73j'
    b'11sHgY9M5tB+rr0RoksZTBVYSQgXX+gcTSTLSUVf858zw4Si6jsKoVvkTeRWqBcePY6ELf5jk00dK67DEt2EZ22URm5dD6bN'
    b'RRE/R8UyM2LDTjo80hpaFwyoiEG8qUSCM2/U0jgXvk3mIWsXDick7iipd3LYW/RZPTL2JlBf8t2rDAljJ5ttCN25tpiurG61'
    b'8SmDAKLiTMLtKgy/UQUlOeBfjNvboSNSfHRzDSDgVst8E0E9gVM/MFcQuM+jtyuvVu54biARdwyGPWvLJWJYPIo2Pkhm8+NR'
    b'2+r3ox0FOmD1l/msfG7H1ycocfjymERvMOYaTbeSiw05tvO3Pz+xiZuyiqezicY+0CSV+x/SAQ3aMRyjmE29mozh0oK74c2A'
    b'CxNcSiu+7z48AUIBwAz4tLub5HcfJnqOoUsoNB5qyuDM8rBTXw0Zj1da9GJ4eCrUp402OHA74+59UNf0wGg4DwaWlIdYH289'
    b'Bw7qkRRJ2zjHRDGZCSbXkllwBrJqeF2pY/HUTF0prKF1+7d/MK6Y2uC+uuPvvuybSZOxZw3FrKIU6lVMtrk+CD0k8bqEZEeZ'
    b'5B6el2xcxgCc0D42szwRqbD/xSs0/908EpQoogiP4/yABChJOAZDK6Fd6eyDYutt2XnKiXGYA/FirfrAwdf7CWyA9b/hVtWD'
    b'xCkz7MG47bQW6YcE5/PUECF07j1LwlqfdahdL0ocqKlCC5r08Gnhw+gCu9QO2YNm8WHb8mGVt9GxId8oQD9HEQSl4+1+AsZm'
    b'AJscKt84y2TO1CfIl0Vga5Blyg9yHLfmV910GpN/9+GkPQXtvHb/2IF+6nvNwtnoseMoXzUucWRpKquEjyeKyP9nklEBLVkE'
    b'6hy1dJjfPyAzRgHjhajcFXzY0THU1Ai7Y7njZi4gLwgh9OJoP9zzMhlkBMWq7IdrTu9pPpE5sHwMGrOlbCYBr87KNLZ1DLfO'
    b'LTI71BBwMbj5/azwPL8jcVQa8jBxm8G/6dxwBF+6LdMkF9Fu/Ke+aRXhvUqrGssZZasFoiE2vZQaXTFbGPqQXWwhVN1asSnp'
    b'N6oL2MuA5KvPSQLopW1H0I1m6dd+rB4oztZdaJ5/+sp3FzXNXgRnNTbZJpPDNlTpi676bXujiVwbavgWrV3CN+tR5HriUrnZ'
    b'lh4S9l0XQhfB+RewEXwz/5yMnXuGM/H+w2izOpZ9TXbDG9UlrP8EA9ErkpaoWpKutOI9IPvAlJCJG4bBo/aRnNuRIrveiM8x'
    b'8wIBtbypy7U3MipfBvcliPJObeiZvmSnFsSfyNWNgo2zPyuBBiS3fBx2y8oT4qPoA0gCuwF1MG1hB1XHoygyvS7FoFILQRjJ'
    b'SEYz/d1csIETOJt53VRjPOuC1w9qE+tVBiXW3cLZK9B219LkE7winjNdZQRz4PH7wqfNm3RFancwtwN4cljKrpkqbXpSwuS+'
    b'nXncZsgA7Thtazx844KT2GZPUSCcEw2xfhmjBHaYP3rgENmeBeTc6MI97SsQhC3LZxruTkdFCV1iKoFC2Zqm5BaaYFAb40UU'
    b'vmXsWXPXAZC2AfEHTMRPkgInxw9Rp1r392KzDNbPRF+sZSH0mX6uk9BXBjBT3sXAymXNpLvElXTwpjbA5qedSZPraJQGCSsD'
    b'EhtoHfA5uiaM1JDVhn1IdkYsGwOv9XNJvWMsX8PBai8xCOY8V8EbtboHjOhpqgJWKrbE6EZFdqKKCFNnYyHhWKh6JJaChupy'
    b'X9ACnG8QkYAxppzNgl0k78tvp/d5Y44tk/NhxHH0qpz8frZ4g5mgYruh+r6S7W3knSysrB6eyFEyVpB5/TWqCYSk2BteObQB'
    b'gKnnt3yx9BL4fgvw91z21ug4BIYwzYZX3Jsbl5B9MxRnSOAyNkdoLKCS97nhjICIycWrS+eLFd+jhhzv1DAoZMuGv4BS6Ct2'
    b'FPYRbEDVzb8Xy5hVqmDveabNKvqOe/vx3WZvIcz7g2cCuuacfOH5Pi+UbPioV18QCYfmCG0Y9l5CnG02qnAtjS4luIAcPgj3'
    b'2CLoBkLS48Zc3OKKilqmlboNgafMJMFYioLqEjmb3xvBYpud7U0GOMZ4QmrgkWpZo4Hx6xY955kWcahj5slrwKfvfDNt9nca'
    b'WeR8v0Br0X66GvJbZD1iMNdnV4OPsgUqG5SvMumgwxwaRlOMfU0/2c6kTPhgCTVTGHujVr86h8XOwuYF3VyjsJDpUfOMcbxQ'
    b'iWCGCu4A/IxZbaKTPIKDc+5Ykn0aNcltxkv+cXFMzKBWTA1gLFsK0QxtuxfriynhR637GQ/23TMN9BitI3TJgqlCesbBKeGX'
    b'2wTNy/vouI8WEm+7P1oeVDk1PkEoiE1PrtLNyEgxFVWC46X+yd1puJ3+ELTli/VfgXvdAmre8Nn9uonE7iu+HDEOS5mosaFn'
    b'+1tvhrWfWFRYffkMpnh5lfAR7FHiiP78SjWYKNijDG8wR1bRsW1aPfxzjNtBOpsbYJabPudK9I7nO29Lm1NRSBRNr4SFGi3F'
    b'cF3szNWI4k/LTKASWaBeq08UdKEIQEIg8Km47UgWWYB5Bi7DP5iupuqSMdLJ+uGPko3jVFLRqwmgNUqsp/YH67NSprRT8ZP+'
    b'KrrXHmMPU/kXSyaqOdMCQ88KdcaA2N2CL4tfyua+x98a9xF7X2vRslRA7Ti7uVGE5FcvvPHPA9mMeMCYHNTxn4LpBl8c2KiE'
    b'kAOQvhbEGRkKzUshDookiZgsf1obsCxycS/3PUTaDqqMs8P38n2RHMzbahzPCG+lXur0WUwAVTCKJR5l+kb/s8i7wNiW+Tfc'
    b'rdUXw3PRPgImTqJWC8P0KzR9nO2RiHSfSvxsVOAAp9sv0SEU69xgi9AHkHsxQsL+0gZYT2PdKK5q+mLEXHZaNl+N7AQ+mDDw'
    b'vgpduMuuSi/CPsf6kHUwOjDHo9y5ybGDClo0ns6W+Mm1rx82WWZhKdxHlZ9viyaRej9/YXi8gyKSLXZybxiIHSuEubVPa98s'
    b'Y+fK+XwvBqEf1KaLPA5Rzv9LxH9BkfciOEIEBtRvt2VdrjFAgBTBwGUqFfIwnrYiU7pbOvVTEQtB3COUpOBrnC/ydw4/XVGI'
    b'MD/paa8vPii82KDZ9fdQRA489TLbOz6oMM9JeqrxQtX/RWOAkrCMtKkKZ8NkMjKCbI9g7aGG6DMJIOntGNpBzfXhFy1QN241'
    b'SxshmQZHhKjcxHzSh4SkF2lWnD2VE1szlw4Sz48GINyqvV7ifiEpboFV9pM+RoRydAlEqJToFWfayetVEu3BYuTtW0LZ7tiv'
    b'uWDw9mE2dg1HiwLPPjRsvpvnlze65smBoC9M1LSYZb94ht/QYhZN1KgU/RV27hpTK6d5aDF1dhIstFMRyEbIuYKeormK/q9B'
    b'/8bvF4oj9t2PduzDRRIQ0y5tMznTDEfGfLvPtQe0klOwg50nKph1clIua/7JX8vBaxpfQzDu9Tm3TPYsTcfq6JQeDoN88xEB'
    b'bboaX5NYJsi2qv76lD48p4wWWzG8vWDeJcqLKK/upKi1IDZ6gcnVFwhxLSldIuQNfK9jwZB5c9RumwGCmjMLOEP/LjxgGivy'
    b'chWPgP1lZc+sZVbkOZkAkhE4K852HX2TS8dN/uaAXvIcKKVd2roAsR5qcYclNZ+191eQeIkklVViPLv6hx8tYPyqd045zExT'
    b'07xJbmS4gKsvsXBFDb7L0+zdkd66bB5/c0/rHZwk+DvKevGmEu8o6UrLHoSrQQy6sIV/m+BgLGIpsEnxr3O9VQAAAABV4nRB'
    b'1ZusRQABrp8C5v4Vw1iRU7HEZ/sCAAAAAARZWg==',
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

UPSTREAM = {'bmad-method': {'asset': 'bmad-method-7.2.1-codex.zip',
                 'repository': 'bmad-code-org/BMAD-METHOD',
                 'root': 'bmad-method-7.2.1-codex',
                 'sha256': '043b645aa2d42ee27ed8c0e480b245785404a2ed555a3a25eb7f3d34d1c180fc',
                 'version': '7.2.1'},
 'codebase-wiki': {'asset': 'codebase-llm-wiki-codex.zip',
                   'repository': 'code-base-llm-wiki',
                   'root': 'codebase-llm-wiki-codex-0.9.1',
                   'sha256': 'a1ac0480e08bccdff21e9eb65b3c906313abad27c21d199730fa54060b900a53',
                   'version': '0.9.1'},
 'merge-reviewer': {'asset': 'merge-reviewer-0.29.1.zip',
                    'repository': 'MergeReviewer',
                    'root': '',
                    'sha256': '710acb03611d5241c7f825c0d4acfa776d96f83be482517450c8558394d3177a',
                    'version': '0.29.1'},
 'release-reviewer': {'asset': 'release-reviewer-0.15.1.zip',
                      'minimumVersion': '0.12.0',
                      'payloadSha256': '852cf39ca96c8eeb13aab629baf3f1caf14e6b530a209fad1c12cb92dfbd3e40',
                      'repository': 'ReleaseReviewer',
                      'root': '',
                      'sha256': 'ef7d3bfd3cda0a3555c57258087f406436b59edf42efeb4527456ec837af9e5c',
                      'version': '0.15.1'}}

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
    if selected is None:
        version = raw.get("version", "unknown")
        if version != VERSION:
            raise UnknownPackageIdentity(
                f"WorkflowKit {version} cannot be upgraded directly to {VERSION}. "
                "Install into a new directory and migrate user data manually."
            )
        raise UnknownPackageIdentity("Installed current profile identity differs from its reviewed BMAD mode.")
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

WIKI_INSTALLED_VERSION_SHA256 = '179a5390966e85c2071a87c1b31de13df67460665196f6529f8c4986842f81e5'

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
    extension_expected = KIT_EXTENSION_FILES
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
