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
    "div",
    {
      "class": "toolbar"
    },
    [
      [
        "div",
        {
          "class": "tool-group"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn gold",
              "id": "pickGameBtn"
            },
            [
              "牌局 #",
              [
                "span",
                {
                  "id": "gameNumVal"
                },
                [
                  "1"
                ]
              ],
              " ▾"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "randomBtn"
            },
            [
              "随机新局"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "replayBtn"
            },
            [
              "重玩本局"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "hud-strip"
        },
        [
          [
            "span",
            {},
            [
              "剩余",
              [
                "b",
                {
                  "id": "leftVal"
                },
                [
                  "52"
                ]
              ]
            ]
          ],
          [
            "span",
            {},
            [
              "步数",
              [
                "b",
                {
                  "id": "movesVal"
                },
                [
                  "0"
                ]
              ]
            ]
          ],
          [
            "span",
            {},
            [
              "用时",
              [
                "b",
                {
                  "id": "timeVal"
                },
                [
                  "00:00"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "tool-group"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "undoBtn",
              "disabled": ""
            },
            [
              "↶ 撤销"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "redoBtn",
              "disabled": ""
            },
            [
              "↷ 重做"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "hintBtn"
            },
            [
              "💡 提示"
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "main",
    {
      "class": "table-wrap"
    },
    [
      [
        "div",
        {
          "class": "top-slots",
          "id": "topSlots"
        },
        [
          [
            "div",
            {
              "class": "slot free",
              "data-zone": "free",
              "data-idx": "0"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot free",
              "data-zone": "free",
              "data-idx": "1"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot free",
              "data-zone": "free",
              "data-idx": "2"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot free",
              "data-zone": "free",
              "data-idx": "3"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "king-box",
              "id": "kingBox",
              "title": "WinXP 经典国王：随时关注你的出牌方向"
            },
            [
              [
                "svg",
                {
                  "width": "26",
                  "height": "26",
                  "viewBox": "0 0 24 24"
                },
                [
                  [
                    "path",
                    {
                      "d": "M4 9l3 2 5-6 5 6 3-2-2 7H6L4 9z",
                      "fill": "#eab308",
                      "stroke": "#000",
                      "stroke-width": "1.3"
                    },
                    []
                  ],
                  [
                    "rect",
                    {
                      "x": "6",
                      "y": "15",
                      "width": "12",
                      "height": "6",
                      "rx": "2",
                      "fill": "#fde68a",
                      "stroke": "#000",
                      "stroke-width": "1.3"
                    },
                    []
                  ],
                  [
                    "circle",
                    {
                      "cx": "11",
                      "cy": "17.5",
                      "r": "1.1",
                      "fill": "#000"
                    },
                    []
                  ],
                  [
                    "circle",
                    {
                      "cx": "15",
                      "cy": "17.5",
                      "r": "1.1",
                      "fill": "#000"
                    },
                    []
                  ],
                  [
                    "path",
                    {
                      "d": "M11 19.8h4",
                      "stroke": "#b91c1c",
                      "stroke-width": "1.3",
                      "stroke-linecap": "round"
                    },
                    []
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot found",
              "data-zone": "found",
              "data-idx": "0"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                [
                  "♠"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot found",
              "data-zone": "found",
              "data-idx": "1"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                [
                  "♥"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot found",
              "data-zone": "found",
              "data-idx": "2"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                [
                  "♣"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "slot found",
              "data-zone": "found",
              "data-idx": "3"
            },
            [
              [
                "span",
                {
                  "class": "slot-mark"
                },
                [
                  "♦"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "tableau",
          "id": "tableau"
        },
        []
      ]
    ]
  ],
  [
    "div",
    {
      "id": "dragLayer"
    },
    []
  ],
  [
    "div",
    {
      "id": "fxLayer"
    },
    []
  ],
  [
    "div",
    {
      "class": "modal-mask",
      "id": "pickModal"
    },
    [
      [
        "div",
        {
          "class": "dialog-card"
        },
        [
          [
            "h2",
            {},
            [
              "选择经典牌局编号"
            ]
          ],
          [
            "p",
            {},
            [
              "1:1 复刻微软 Windows XP 空当接龙官方发牌算法，输入 ",
              [
                "b",
                {},
                [
                  "1 ~ 32000"
                ]
              ],
              " 即可还原原版完全一致的牌面："
            ]
          ],
          [
            "input",
            {
              "type": "number",
              "class": "num-inp",
              "id": "gameNumInp",
              "min": "1",
              "max": "32000",
              "value": "1"
            },
            []
          ],
          [
            "div",
            {
              "class": "preset-chips"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "p-chip",
                  "data-num": "1"
                },
                [
                  "#1 经典开局"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "p-chip",
                  "data-num": "617"
                },
                [
                  "#617 微软招牌局"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "p-chip",
                  "data-num": "1941"
                },
                [
                  "#1941 高难度名局"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "p-chip",
                  "data-num": "11982"
                },
                [
                  "#11982 著名无解局"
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
                  "class": "dlg-btn",
                  "id": "pickCancelBtn"
                },
                [
                  "取消"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "dlg-btn primary",
                  "id": "pickOkBtn"
                },
                [
                  "开始该局"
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
      "id": "winMask"
    },
    [
      [
        "canvas",
        {
          "id": "winCanvas"
        },
        []
      ],
      [
        "div",
        {
          "class": "dialog-card",
          "style": "text-align:center;"
        },
        [
          [
            "h2",
            {
              "style": "font-size:26px;"
            },
            [
              "🎉 恭喜过关！"
            ]
          ],
          [
            "p",
            {
              "id": "winDesc",
              "style": "margin:10px 0 18px;font-size:14px;color:#d1fae5;"
            },
            []
          ],
          [
            "div",
            {
              "class": "dlg-acts",
              "style": "justify-content:center;"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "dlg-btn primary",
                  "id": "winNextBtn"
                },
                [
                  "挑战下一局"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "dlg-btn",
                  "id": "winRandBtn"
                },
                [
                  "随机新局"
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
      "class": "toast",
      "id": "toast"
    },
    []
  ]
]
