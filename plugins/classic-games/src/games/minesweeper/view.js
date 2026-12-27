/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
  [
    "div",
    {
      "id": "xyzzyPixel",
      "aria-hidden": "true"
    },
    []
  ],
  [
    "header",
    {
      "class": "topbar"
    },
    [
      [
        "div",
        {
          "class": "topbar-inner"
        },
        [
          [
            "div",
            {
              "class": "topbar-right"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "soundBtn"
                },
                [
                  "🔊 音效"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn icon",
                  "id": "themeToggle",
                  "title": "切换日间/夜间模式"
                },
                []
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "main",
    {
      "class": "stage"
    },
    [
      [
        "div",
        {
          "class": "quick-bar"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "q-btn active",
              "data-diff": "beginner"
            },
            [
              "初级 9×9"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "q-btn",
              "data-diff": "intermediate"
            },
            [
              "中级 16×16"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "q-btn",
              "data-diff": "expert"
            },
            [
              "高级 30×16"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "q-btn",
              "id": "openCustomQuick"
            },
            [
              "自定义..."
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "q-btn flag-mode",
              "id": "touchFlagBtn",
              "title": "手机端可切为点击直接插旗"
            },
            [
              "⛏ 挖开模式"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "ms-window",
          "id": "msWindow"
        },
        [
          [
            "div",
            {
              "class": "ms-titlebar"
            },
            [
              [
                "span",
                {
                  "class": "ms-title-left"
                },
                [
                  "💣 扫雷"
                ]
              ],
              [
                "div",
                {
                  "class": "ms-winbtns"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "ms-wbtn",
                      "id": "winResetBtn",
                      "title": "新游戏 (F2)"
                    },
                    [
                      "↻"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "ms-menubar",
              "id": "menuBar"
            },
            [
              [
                "div",
                {
                  "class": "menu-item",
                  "data-menu": "game"
                },
                [
                  " 游戏(G) ",
                  [
                    "div",
                    {
                      "class": "menu-drop"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "new"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "开局(N)"
                            ]
                          ],
                          [
                            "span",
                            {},
                            [
                              "F2"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-sep"
                        },
                        []
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt checked",
                          "data-act": "beginner"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "初级(B)"
                            ]
                          ],
                          [
                            "span",
                            {},
                            [
                              "9×9"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "intermediate"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "中级(I)"
                            ]
                          ],
                          [
                            "span",
                            {},
                            [
                              "16×16"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "expert"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "高级(E)"
                            ]
                          ],
                          [
                            "span",
                            {},
                            [
                              "30×16"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "custom"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "自定义(C)..."
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-sep"
                        },
                        []
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "marks"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "标记(?)(M)"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "menu-sep"
                        },
                        []
                      ],
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "records"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "扫雷英雄榜(T)..."
                            ]
                          ]
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "menu-item",
                  "data-menu": "help"
                },
                [
                  " 帮助(H) ",
                  [
                    "div",
                    {
                      "class": "menu-drop"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "menu-opt",
                          "data-act": "about"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "操作说明与彩蛋..."
                            ]
                          ]
                        ]
                      ]
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "ms-body"
            },
            [
              [
                "div",
                {
                  "class": "ms-header"
                },
                [
                  [
                    "div",
                    {
                      "class": "led-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "led-bg"
                        },
                        [
                          "888"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "led-val",
                          "id": "mineLed"
                        },
                        [
                          "010"
                        ]
                      ]
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "face-btn",
                      "id": "faceBtn",
                      "title": "重新开始 (F2)"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "led-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "led-bg"
                        },
                        [
                          "888"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "led-val",
                          "id": "timeLed"
                        },
                        [
                          "000"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "board-scroll"
                },
                [
                  [
                    "div",
                    {
                      "class": "ms-board",
                      "id": "board"
                    },
                    []
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "ms-result-bar",
                  "id": "resultBar"
                },
                [
                  [
                    "span",
                    {
                      "id": "resultText"
                    },
                    [
                      "游戏结束"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "id": "resultRestartBtn"
                    },
                    [
                      "↻ 再来一局"
                    ]
                  ]
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "p",
        {
          "class": "hint-line"
        },
        [
          "电脑：左键挖开 · 右键插旗 · 中键或左右键同时按/点击数字双开 · F2 重开 ｜ 手机：长按插旗或切「插旗模式」"
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "modal-mask",
      "id": "customModal"
    },
    [
      [
        "div",
        {
          "class": "win-dialog"
        },
        [
          [
            "div",
            {
              "class": "ms-titlebar"
            },
            [
              [
                "span",
                {},
                [
                  "自定义雷区"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "dlg-body"
            },
            [
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "label",
                    {},
                    [
                      "高度 (9-24)："
                    ]
                  ],
                  [
                    "input",
                    {
                      "type": "number",
                      "class": "dlg-inp",
                      "id": "inpRows",
                      "min": "9",
                      "max": "24",
                      "value": "16"
                    },
                    []
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "label",
                    {},
                    [
                      "宽度 (9-30)："
                    ]
                  ],
                  [
                    "input",
                    {
                      "type": "number",
                      "class": "dlg-inp",
                      "id": "inpCols",
                      "min": "9",
                      "max": "30",
                      "value": "16"
                    },
                    []
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "label",
                    {},
                    [
                      "雷数 (10-668)："
                    ]
                  ],
                  [
                    "input",
                    {
                      "type": "number",
                      "class": "dlg-inp",
                      "id": "inpMines",
                      "min": "10",
                      "max": "668",
                      "value": "40"
                    },
                    []
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-acts"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "id": "customOk"
                    },
                    [
                      "确定"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "data-close": "customModal"
                    },
                    [
                      "取消"
                    ]
                  ]
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "modal-mask",
      "id": "recordsModal"
    },
    [
      [
        "div",
        {
          "class": "win-dialog"
        },
        [
          [
            "div",
            {
              "class": "ms-titlebar"
            },
            [
              [
                "span",
                {},
                [
                  "扫雷英雄榜"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "dlg-body"
            },
            [
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "初级 (9×9)："
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "recBeg"
                    },
                    [
                      "999 秒"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "中级 (16×16)："
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "recInt"
                    },
                    [
                      "999 秒"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-row"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "高级 (30×16)："
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "recExp"
                    },
                    [
                      "999 秒"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-acts"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "id": "resetRecBtn"
                    },
                    [
                      "重新计分"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "data-close": "recordsModal"
                    },
                    [
                      "确定"
                    ]
                  ]
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "modal-mask",
      "id": "aboutModal"
    },
    [
      [
        "div",
        {
          "class": "win-dialog",
          "style": "max-width:420px;"
        },
        [
          [
            "div",
            {
              "class": "ms-titlebar"
            },
            [
              [
                "span",
                {},
                [
                  "关于扫雷 & 初代 xyzzy 彩蛋历史"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "dlg-body",
              "style": "line-height:1.75;max-height:74vh;overflow-y:auto;"
            },
            [
              [
                "p",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "一、扫雷是谁开发的？"
                    ]
                  ],
                  [
                    "br",
                    {},
                    []
                  ],
                  " 初代 Windows 扫雷由微软工程师 ",
                  [
                    "b",
                    {},
                    [
                      "Robert Donner（罗伯特·唐纳）"
                    ]
                  ],
                  "与 ",
                  [
                    "b",
                    {},
                    [
                      "Curt Johnson（柯特·约翰逊）"
                    ]
                  ],
                  "于 ",
                  [
                    "b",
                    {},
                    [
                      "1989–1990 年"
                    ]
                  ],
                  "联合开发。最初收录于 ",
                  [
                    "i",
                    {},
                    [
                      "Microsoft Entertainment Pack"
                    ]
                  ],
                  "（Windows 3.0 娱乐包），",
                  [
                    "b",
                    {},
                    [
                      "1992 年"
                    ]
                  ],
                  "随 ",
                  [
                    "b",
                    {},
                    [
                      "Windows 3.1"
                    ]
                  ],
                  " 正式内置进操作系统，初衷是帮助早期电脑用户自然熟悉鼠标的左键点击、右键操作与精准定位。"
                ]
              ],
              [
                "p",
                {
                  "style": "margin-top:9px;"
                },
                [
                  [
                    "b",
                    {},
                    [
                      "二、作弊彩蛋 ",
                      [
                        "code",
                        {},
                        [
                          "xyzzy"
                        ]
                      ],
                      " 是如何产生的？"
                    ]
                  ],
                  [
                    "br",
                    {},
                    []
                  ],
                  [
                    "code",
                    {},
                    [
                      "xyzzy"
                    ]
                  ],
                  " 是计算机极客史上最著名的“魔法咒语”之一，最早出自 ",
                  [
                    "b",
                    {},
                    [
                      "1976 年"
                    ]
                  ],
                  "经典文字冒险游戏",
                  [
                    "b",
                    {},
                    [
                      "《巨洞冒险》（Colossal Cave Adventure）"
                    ]
                  ],
                  "（Will Crowther 与 Don Woods 创作，输入即可在洞穴间瞬间传送）。",
                  [
                    "br",
                    {},
                    []
                  ],
                  " 当年 ",
                  [
                    "b",
                    {},
                    [
                      "Robert Donner"
                    ]
                  ],
                  " 开发扫雷时，为方便自己内部调试雷区分布，便借用这句极客暗号在代码里埋入了一个调试后门：开启后会把 Windows 屏幕最左上角坐标 ",
                  [
                    "code",
                    {},
                    [
                      "(0, 0)"
                    ]
                  ],
                  " 的 1 个像素点改成白色（安全）或黑色（地雷）。因为极其隐蔽，正式版发布时干脆作为彩蛋保留了下来，一路延续到 ",
                  [
                    "b",
                    {},
                    [
                      "Windows 95 / 98 / ME / 2000 / XP"
                    ]
                  ],
                  "，直到 Windows Vista 重写扫雷后才被移除。"
                ]
              ],
              [
                "p",
                {
                  "style": "margin-top:9px;"
                },
                [
                  [
                    "b",
                    {},
                    [
                      "三、操作说明与彩蛋触发方法"
                    ]
                  ],
                  [
                    "br",
                    {},
                    []
                  ],
                  " • ",
                  [
                    "b",
                    {},
                    [
                      "常规操作："
                    ]
                  ],
                  "左键翻开、右键插旗；对已翻开数字按",
                  [
                    "b",
                    {},
                    [
                      "鼠标中键"
                    ]
                  ],
                  "或",
                  [
                    "b",
                    {},
                    [
                      "左右键同时按"
                    ]
                  ],
                  "（或直接点击满足旗数的数字）可快速双开周围安全格；手机端",
                  [
                    "b",
                    {},
                    [
                      "长按格子"
                    ]
                  ],
                  "即可插旗。",
                  [
                    "br",
                    {},
                    []
                  ],
                  " • ",
                  [
                    "b",
                    {},
                    [
                      "触发彩蛋："
                    ]
                  ],
                  "直接用键盘依次输入 ",
                  [
                    "b",
                    {},
                    [
                      [
                        "code",
                        {},
                        [
                          "xyzzy"
                        ]
                      ]
                    ]
                  ],
                  "，再按下 ",
                  [
                    "b",
                    {},
                    [
                      [
                        "code",
                        {},
                        [
                          "Shift"
                        ]
                      ]
                    ]
                  ],
                  "（或 ",
                  [
                    "b",
                    {},
                    [
                      [
                        "code",
                        {},
                        [
                          "Shift + Enter"
                        ]
                      ]
                    ]
                  ],
                  "），页面",
                  [
                    "b",
                    {},
                    [
                      "最左上角"
                    ]
                  ],
                  "会出现 1 个极小作弊像素点——鼠标悬停到安全格为",
                  [
                    "b",
                    {},
                    [
                      "白色"
                    ]
                  ],
                  "，悬停到地雷格为",
                  [
                    "b",
                    {},
                    [
                      "黑色"
                    ]
                  ],
                  "（再次输入可关闭）。"
                ]
              ],
              [
                "div",
                {
                  "class": "dlg-acts"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win-btn",
                      "data-close": "aboutModal"
                    },
                    [
                      "确定"
                    ]
                  ]
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ]
]
