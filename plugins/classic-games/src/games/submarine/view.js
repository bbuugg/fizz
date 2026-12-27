/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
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
                  "class": "top-btn on",
                  "id": "crtBtn"
                },
                [
                  "📺 CRT 扫描线"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn on",
                  "id": "soundBtn"
                },
                [
                  "🔊 复古音效"
                ]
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
      "class": "stage-wrap"
    },
    [
      [
        "div",
        {
          "class": "win95-window"
        },
        [
          [
            "div",
            {
              "class": "win95-titlebar"
            },
            [
              [
                "span",
                {
                  "class": "win95-title-left"
                },
                [
                  "⚓ WinDepth.exe — 1995 反潜驱逐战"
                ]
              ],
              [
                "div",
                {
                  "class": "win95-winbtns"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win95-wbtn",
                      "id": "pauseWinBtn",
                      "title": "暂停 (P)"
                    },
                    [
                      "_"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win95-wbtn",
                      "id": "resetWinBtn",
                      "title": "重开"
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
              "class": "win95-hud"
            },
            [
              [
                "div",
                {
                  "class": "hud-cell gold"
                },
                [
                  [
                    "span",
                    {
                      "class": "lbl"
                    },
                    [
                      "SCORE"
                    ]
                  ],
                  [
                    "span",
                    {
                      "id": "hudScore"
                    },
                    [
                      "000000"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hud-cell cyan"
                },
                [
                  [
                    "span",
                    {
                      "class": "lbl"
                    },
                    [
                      "HIGH"
                    ]
                  ],
                  [
                    "span",
                    {
                      "id": "hudHigh"
                    },
                    [
                      "000000"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hud-cell"
                },
                [
                  [
                    "span",
                    {
                      "class": "lbl"
                    },
                    [
                      "STAGE"
                    ]
                  ],
                  [
                    "span",
                    {
                      "id": "hudStage"
                    },
                    [
                      "1 (0/10)"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hud-cell red"
                },
                [
                  [
                    "span",
                    {
                      "class": "lbl"
                    },
                    [
                      "SHIP/BOMB"
                    ]
                  ],
                  [
                    "span",
                    {
                      "id": "hudShipBomb"
                    },
                    [
                      "♥3 · 💣5"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "screen-wrap"
            },
            [
              [
                "canvas",
                {
                  "id": "gameCanvas",
                  "width": "480",
                  "height": "360"
                },
                []
              ],
              [
                "div",
                {
                  "class": "crt-overlay",
                  "id": "crtOverlay"
                },
                []
              ],
              [
                "div",
                {
                  "class": "game-overlay",
                  "id": "overlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "ov-logo"
                    },
                    [
                      "WinDepth"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "ov-ver"
                    },
                    [
                      "1995 CLASSIC · 反潜驱逐战 1:1 复刻"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "ov-desc",
                      "id": "ovDesc"
                    },
                    [
                      " 预判潜艇航速，从驱逐舰船头投放深水炸弹（随航向自动调头）！",
                      [
                        "br",
                        {},
                        []
                      ],
                      " 击沉潜艇产生",
                      [
                        "b",
                        {},
                        [
                          "烈焰火球引发连锁爆破"
                        ]
                      ],
                      "，每击沉 1 艘立刻补弹 +1；",
                      [
                        "br",
                        {},
                        []
                      ],
                      " 躲避水雷、鱼雷与追踪导弹，每 3 关进入",
                      [
                        "b",
                        {},
                        [
                          "几何阵型连锁奖励关"
                        ]
                      ],
                      "！ "
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "ov-tips"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "🔥 连锁爆破最高 8× 倍分"
                        ]
                      ],
                      [
                        "span",
                        {},
                        [
                          "✈️ 空中支援轰炸机"
                        ]
                      ],
                      [
                        "span",
                        {},
                        [
                          "🐙 后期深海粉红水母"
                        ]
                      ],
                      [
                        "span",
                        {},
                        [
                          "💣 击沉即补弹"
                        ]
                      ]
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "win95-btn",
                      "id": "startBtn"
                    },
                    [
                      "▶ 开始游戏 (START)"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "win95-statusbar"
            },
            [
              [
                "div",
                {},
                [
                  "移动（自动调头）",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "←"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "→"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "A"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "D"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {},
                [
                  "船头投弹 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Space"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "↓"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Z"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "J"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {},
                [
                  "暂停 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "P"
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
          "class": "touch-pad"
        },
        [
          [
            "div",
            {
              "class": "dpad"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn",
                  "id": "btnLeft"
                },
                [
                  "◀"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn",
                  "id": "btnRight"
                },
                [
                  "▶"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "fire-group"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn fire",
                  "id": "btnDrop",
                  "style": "min-width:110px;"
                },
                [
                  "💣 投弹"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ]
]
