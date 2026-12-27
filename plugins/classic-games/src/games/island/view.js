/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
  [
    "div",
    {
      "class": "game-topbar",
      "aria-label": "游戏控制"
    },
    [
      [
        "div",
        {
          "class": "game-topbar-inner"
        },
        [
          [
            "div",
            {
              "class": "game-topbar-right"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "id": "soundFox",
                  "class": "game-top-btn"
                },
                [
                  "音效：开"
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
      "class": "island-wrap"
    },
    [
      [
        "div",
        {
          "id": "foxApp"
        },
        [
          [
            "div",
            {
              "id": "stage",
              "tabindex": "0",
              "aria-label": "风铃岛三维平台跳跃游戏"
            },
            [
              [
                "canvas",
                {
                  "id": "screen"
                },
                []
              ],
              [
                "div",
                {
                  "id": "hud",
                  "class": "hud",
                  "hidden": ""
                },
                [
                  [
                    "div",
                    {
                      "class": "pill",
                      "id": "levelFox"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "pill",
                      "id": "hp"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "pill",
                      "id": "gold"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "pill",
                      "id": "gems"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "pill",
                      "id": "timeFox"
                    },
                    []
                  ],
                  [
                    "button",
                    {
                      "id": "pauseFox",
                      "type": "button"
                    },
                    [
                      "暂停"
                    ]
                  ]
                ]
              ],
              [
                "canvas",
                {
                  "id": "map",
                  "width": "216",
                  "height": "260",
                  "hidden": ""
                },
                []
              ],
              [
                "div",
                {
                  "id": "msg",
                  "hidden": ""
                },
                []
              ],
              [
                "div",
                {
                  "id": "touchFox",
                  "hidden": ""
                },
                [
                  [
                    "div",
                    {
                      "id": "pad"
                    },
                    [
                      [
                        "div",
                        {
                          "id": "knob"
                        },
                        []
                      ]
                    ]
                  ],
                  [
                    "button",
                    {
                      "id": "jumpFox",
                      "type": "button"
                    },
                    [
                      "跳跃"
                    ]
                  ],
                  [
                    "button",
                    {
                      "id": "homeCam",
                      "type": "button"
                    },
                    [
                      "回正"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "id": "cover",
                  "class": "intro"
                },
                [
                  [
                    "div",
                    {
                      "class": "card"
                    },
                    [
                      [
                        "div",
                        {
                          "id": "eyebrow"
                        },
                        [
                          "浮空群岛 · 无限关卡"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "titleFox"
                        },
                        [
                          "风铃岛"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "descFox"
                        },
                        [
                          "刺桩挡路，机关会咬人，岛会碎。\\n集齐关卡里的风晶，才有资格点亮光环。"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "pickTitle",
                          "hidden": ""
                        },
                        [
                          "已抵达的关卡 · 点击直达"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "pickFox",
                          "hidden": ""
                        },
                        []
                      ],
                      [
                        "button",
                        {
                          "id": "goFox",
                          "type": "button"
                        },
                        [
                          "开始冒险 ›"
                        ]
                      ],
                      [
                        "button",
                        {
                          "hidden": "",
                          "id": "altFox",
                          "type": "button"
                        },
                        [
                          "重玩本关"
                        ]
                      ],
                      [
                        "button",
                        {
                          "hidden": "",
                          "id": "clearFox",
                          "type": "button"
                        },
                        [
                          "清除记录"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "id": "errorFox",
                  "hidden": ""
                },
                [
                  "无法启动 3D 画面，请使用支持 WebGL 的浏览器。"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "foot"
            },
            [
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "WASD / 方向键"
                    ]
                  ],
                  " 移动"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "空格 × 2"
                    ]
                  ],
                  " 二段跳"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "拖动画面 / Q E"
                    ]
                  ],
                  " 转向"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "C"
                    ]
                  ],
                  " 回正"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "P"
                    ]
                  ],
                  " 暂停"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "b",
                    {},
                    [
                      "刺桩"
                    ]
                  ],
                  "要跳过去 · ",
                  [
                    "b",
                    {},
                    [
                      "滑轨"
                    ]
                  ],
                  "自动滑 · ",
                  [
                    "b",
                    {},
                    [
                      "风柱"
                    ]
                  ],
                  "抬升"
                ]
              ],
              [
                "span",
                {
                  "id": "record"
                },
                [
                  "暂无通关纪录"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ]
]
