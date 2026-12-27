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
                  "id": "soundBtn"
                },
                [
                  "🔊 蜂鸣"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "pauseBtn"
                },
                [
                  "⏸ 暂停"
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
          "class": "toolbar"
        },
        [
          [
            "div",
            {
              "class": "seg-group",
              "id": "skinGroup"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "seg-btn active",
                  "data-skin": "nokia"
                },
                [
                  "📟 诺基亚 3310 绿屏"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "seg-btn",
                  "data-skin": "modern"
                },
                [
                  "✨ 现代霓虹"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "seg-group",
              "id": "modeGroup"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "seg-btn active",
                  "data-mode": "wrap",
                  "title": "穿过边缘从另一侧出现（经典 Snake II）"
                },
                [
                  "穿墙模式"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "seg-btn",
                  "data-mode": "wall",
                  "title": "撞到四周边界即结束"
                },
                [
                  "经典围墙"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "seg-btn",
                  "data-mode": "maze",
                  "title": "场地内含固定障碍墙体"
                },
                [
                  "障碍迷宫"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "speed-pill"
            },
            [
              [
                "span",
                {},
                [
                  "速度"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "spd-step",
                  "id": "spdDown"
                },
                [
                  "−"
                ]
              ],
              [
                "span",
                {
                  "id": "spdVal",
                  "style": "min-width:14px;text-align:center;color:#fde047;"
                },
                [
                  "5"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "spd-step",
                  "id": "spdUp"
                },
                [
                  "+"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "device-shell"
        },
        [
          [
            "div",
            {
              "class": "nokia-earpiece",
              "aria-hidden": "true"
            },
            [
              [
                "span",
                {},
                []
              ],
              [
                "span",
                {},
                []
              ],
              [
                "span",
                {},
                []
              ],
              [
                "span",
                {},
                []
              ],
              [
                "span",
                {},
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "modern-hud"
            },
            [
              [
                "div",
                {
                  "class": "m-stat"
                },
                [
                  "得分 ",
                  [
                    "strong",
                    {
                      "id": "mScore"
                    },
                    [
                      "0"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "m-stat",
                  "id": "mBonusWrap",
                  "style": "visibility:hidden;"
                },
                [
                  "奖励 ",
                  [
                    "strong",
                    {
                      "id": "mBonus",
                      "style": "color:#f472b6;"
                    },
                    [
                      "+40"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "m-stat hi"
                },
                [
                  "最高 ",
                  [
                    "strong",
                    {
                      "id": "mHi"
                    },
                    [
                      "0"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "nokia-bezel"
            },
            [
              [
                "div",
                {
                  "class": "nokia-logo"
                },
                [
                  "NOKIA"
                ]
              ],
              [
                "div",
                {
                  "class": "lcd-frame"
                },
                [
                  [
                    "canvas",
                    {
                      "id": "gameCanvas",
                      "width": "384",
                      "height": "294"
                    },
                    []
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "nokia-nav-row"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "nk-btn nk-soft",
                      "id": "nkC",
                      "title": "重开游戏"
                    },
                    [
                      "C"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "nk-btn nk-navi",
                      "id": "nkMenu"
                    },
                    [
                      "开始 / 暂停"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "nk-btn nk-soft",
                      "id": "nkMode",
                      "title": "切换穿墙/障碍模式"
                    },
                    [
                      "模式"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "nokia-keypad"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key",
                  "data-key": "1"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "1"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "oo"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key dir-key",
                  "data-dir": "up",
                  "id": "key2"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "2"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "▲ ABC"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key",
                  "data-key": "3"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "3"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "DEF"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key dir-key",
                  "data-dir": "left",
                  "id": "key4"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "4"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "◀ GHI"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key",
                  "data-action": "pause",
                  "id": "key5"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "5"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "暂停"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key dir-key",
                  "data-dir": "right",
                  "id": "key6"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "6"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "MNO ▶"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key",
                  "data-key": "7"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "7"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "PQRS"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key dir-key",
                  "data-dir": "down",
                  "id": "key8"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "8"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "▼ TUV"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "nk-btn nk-key",
                  "data-key": "9"
                },
                [
                  [
                    "span",
                    {
                      "class": "k-num"
                    },
                    [
                      "9"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "k-sub"
                    },
                    [
                      "WXYZ"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "modern-dpad"
            },
            [
              [
                "div",
                {},
                []
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "md-btn",
                  "data-dir": "up"
                },
                [
                  "▲"
                ]
              ],
              [
                "div",
                {},
                []
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "md-btn",
                  "data-dir": "left"
                },
                [
                  "◀"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "md-btn",
                  "data-dir": "down"
                },
                [
                  "▼"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "md-btn",
                  "data-dir": "right"
                },
                [
                  "▶"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "key-hint"
        },
        [
          " 键盘操控：",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "↑"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "↓"
            ]
          ],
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
          " 或 ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "W"
            ]
          ],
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
              "S"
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
          ],
          " 或 诺基亚数字键 ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "2"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "4"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "6"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "8"
            ]
          ],
          " · ",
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
              "P"
            ]
          ],
          " 开始或暂停 · 屏幕支持滑动转向 "
        ]
      ]
    ]
  ]
]
