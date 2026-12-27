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
                  "class": "top-btn",
                  "id": "ghostBtn",
                  "title": "开关方块下落投影"
                },
                [
                  "👻 投影: 关"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "bgmBtn"
                },
                [
                  "🎵 BGM: 关"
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
                  "🔊 音效"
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
          "class": "skin-switch",
          "id": "skinSwitch"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "skin-btn active",
              "data-skin": "neon"
            },
            [
              "✨ 现代霓虹"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "skin-btn",
              "data-skin": "gb"
            },
            [
              "🕹 GameBoy 经典绿屏"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "console-shell"
        },
        [
          [
            "div",
            {
              "class": "gb-bezel-top"
            },
            [
              [
                "span",
                {
                  "class": "gb-led"
                },
                [
                  [
                    "i",
                    {},
                    []
                  ],
                  "BATTERY"
                ]
              ],
              [
                "span",
                {},
                [
                  "DOT MATRIX WITH STEREO SOUND"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "game-grid"
            },
            [
              [
                "div",
                {
                  "class": "side-box"
                },
                [
                  [
                    "div",
                    {
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "HOLD 暂存"
                        ]
                      ],
                      [
                        "canvas",
                        {
                          "class": "mini-canvas",
                          "id": "holdCanvas",
                          "width": "84",
                          "height": "64"
                        },
                        []
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "LEVEL"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "mini-val",
                          "id": "lvVal"
                        },
                        [
                          "1"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "LINES"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "mini-val",
                          "id": "linesVal"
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
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "COMBO"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "mini-val",
                          "id": "comboVal"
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
                  "class": "board-wrap",
                  "id": "boardWrap"
                },
                [
                  [
                    "canvas",
                    {
                      "id": "boardCanvas",
                      "width": "300",
                      "height": "600"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "ov-mask",
                      "id": "ovMask"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "ov-title",
                          "id": "ovTitle"
                        },
                        [
                          "TETRIS"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "ov-sub",
                          "id": "ovSub"
                        },
                        [
                          "GameBoy 绿屏 & 现代霓虹双皮肤",
                          [
                            "br",
                            {},
                            []
                          ],
                          "幽灵落点 · Hold 暂存 · 消行连击"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "ov-btn",
                          "id": "startBtn"
                        },
                        [
                          "▶ 开始游戏"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "side-box"
                },
                [
                  [
                    "div",
                    {
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "SCORE"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "mini-val",
                          "id": "scoreVal"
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
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "HI-SCORE"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "mini-val",
                          "id": "hiVal"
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
                      "class": "mini-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "mini-lbl"
                        },
                        [
                          "NEXT 预览"
                        ]
                      ],
                      [
                        "canvas",
                        {
                          "class": "mini-canvas",
                          "id": "nextCanvas",
                          "width": "84",
                          "height": "196"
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
            "div",
            {
              "class": "key-bar"
            },
            [
              [
                "span",
                {},
                [
                  "移动 ",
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
                  ]
                ]
              ],
              [
                "span",
                {},
                [
                  "旋转 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "↑"
                    ]
                  ],
                  "/",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "X"
                    ]
                  ],
                  "/",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Z"
                    ]
                  ]
                ]
              ],
              [
                "span",
                {},
                [
                  "缓降 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "↓"
                    ]
                  ]
                ]
              ],
              [
                "span",
                {},
                [
                  "直落 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Space"
                    ]
                  ]
                ]
              ],
              [
                "span",
                {},
                [
                  "暂存 ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "C"
                    ]
                  ],
                  "/",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Shift"
                    ]
                  ]
                ]
              ],
              [
                "span",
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
              "class": "t-left"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn",
                  "id": "tLeft"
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
                  "id": "tDown"
                },
                [
                  "▼"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn",
                  "id": "tRight"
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
              "class": "t-right"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn",
                  "id": "tHold"
                },
                [
                  "暂存"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn accent",
                  "id": "tRot"
                },
                [
                  "旋转"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "t-btn drop",
                  "id": "tDrop"
                },
                [
                  "直落"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ]
]
