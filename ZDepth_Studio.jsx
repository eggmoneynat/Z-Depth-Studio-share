/*  Z-Depth Studio → After Effects (Camera Lens Blur + FOCUS 널)
    -------------------------------------------------------------
    스튜디오에서 맞춘 값을 AE Camera Lens Blur(CLB)에 그대로 옮기고,
    뎁스맵 위의 '위치'로 초점을 잡는 FOCUS 널을 만든다.

    사용법
      1) 컴프에서 블러를 걸 레이어(원본)와 뎁스 레이어(depth PNG 시퀀스)를 함께 선택한다.
         - 뎁스 레이어는 이름에 'depth'가 들어 있거나, 다른 하나의 선택 레이어.
         - 이미 CLB의 Blur Map Layer가 지정돼 있으면 블러 레이어 하나만 선택해도 된다.
      2) File › Scripts › Run Script File… → 이 파일.
      3) 창에 스튜디오의 "AE 값 복사" 내용을 붙여넣고 적용 (비워 두면 기본값).
      4) FOCUS 널을 초점 맞출 곳으로 옮긴다. 위치에 키프레임을 주면 초점이 따라간다 (rack focus).

    FOCUS 널 이펙트 컨트롤
      Follow Depth      : 켜면 널 위치의 뎁스 값이 초점. 끄면 Studio Focus 값을 그대로 씀.
      Studio Focus      : 스튜디오 '초점' 값 (0~1). Follow Depth를 끈 경우에만 쓰임.
      Sample Size (px)  : 읽는 영역 크기 (컴프 px). 뎁스가 거칠면 키운다.
      Focus Offset      : 읽은 값에 더하는 보정 (0~1 기준 %, +는 가까운 쪽).
      Focus Readout     : 지금 Blur Focal Distance (읽기 전용, 스튜디오 '초점'과 같은 숫자).

    CLB 측정 (AE 26.3, 2026-12-17)
      Blur Focal Distance 스크립트 범위 0~1 (스튜디오 초점 값 그대로).
      블러 반경 = Blur Radius × |뎁스 − 초점| ÷ max(초점, 1 − 초점)
        → 초점에서 가장 먼 끝(0 또는 1)이 항상 Blur Radius만큼 흐려진다. 스튜디오도 같은 식.
*/
(function () {
    var TITLE = "Z-Depth Studio";
    var HELP = "FOCUS 널 컨트롤\n· 널 위치 = 초점. 옮기면 그 지점의 뎁스 값이 Blur Focal Distance가 된다. 위치 키프레임 = 랙 포커스.\n· Follow Depth: 켜면 매 프레임 널 위치의 뎁스를 읽어 초점으로. 끄면 Studio Focus 숫자로 고정.\n· Studio Focus: 스튜디오 초점 값 (0~1). Follow Depth를 끈 경우에만 쓰임. 직접 바꾸거나 키프레임 가능.\n· Sample Size (px): 널 주변 몇 px를 평균해 읽을지. 경계·노이즈에서 초점이 튀면 키운다.\n· Focus Offset: 읽은 값에 더하는 보정 (%). +는 가까운 쪽, −는 먼 쪽으로 초점을 민다.\n· Focus Readout: 지금 실제 초점 값 (읽기 전용, 빨간 숫자 = 표현식이 계산한 값).";
    var CLB = "ADBE Camera Lens Blur";
    function P(n) { return "ADBE Camera Lens Blur-00" + (n < 10 ? "0" : "") + n; }
    // 1 Radius · 3 Shape · 4 Roundness · 10 Layer · 11 Channel · 12 Placement · 13 Focal · 14 Invert
    // 17 Gain · 18 Threshold · 19 Saturation · 21 Repeat Edge Pixels · 22 Use Linear Working Space

    var comp = app.project.activeItem;
    if (!(comp instanceof CompItem)) { alert("컴프를 열고 레이어를 선택한 뒤 실행하세요.", TITLE); return; }
    var sel = comp.selectedLayers;
    if (!sel.length) { alert("블러를 걸 레이어와 뎁스 레이어를 선택하세요.", TITLE); return; }

    // ---- 값 입력 창 ----
    var S = null;
    if ($.global.__ZDEPTH_TEST !== undefined) {   // 자동 테스트용: 창 없이 값 사용 (null = 기본값)
        S = $.global.__ZDEPTH_TEST; $.global.__ZDEPTH_TEST = undefined;
    } else {
    var w = new Window("dialog", TITLE);
    w.alignChildren = "fill";
    w.add("statictext", undefined, "스튜디오의 \"AE 값 복사\" 내용을 붙여넣으세요 (비워 두면 기본값):");
    var box = w.add("edittext", [0, 0, 460, 150], "", { multiline: true, scrolling: true });
    var help = w.add("statictext", [0, 0, 460, 132], HELP, { multiline: true });
    var g = w.add("group"); g.alignment = "right";
    g.add("button", undefined, "취소", { name: "cancel" });
    var ok = g.add("button", undefined, "적용", { name: "ok" });
    ok.onClick = function () {
        var txt = box.text.replace(/^\s+|\s+$/g, "");
        if (txt) {
            try { S = eval("(" + txt + ")"); } catch (e) { alert("값을 읽지 못했습니다. 스튜디오에서 다시 복사하세요.\n" + e.message, TITLE); return; }
            if (!S || S.zdepth !== "clb") { alert("Z-Depth Studio의 값이 아닙니다.", TITLE); return; }
        }
        w.close(1);
    };
    if (w.show() !== 1) return;
    }
    var custom = !!S;
    if (!S) S = {};
    var radius1920 = num(S.blurRadius1920, 16), focal = num(S.focalDistance, 0.5);
    var pt = (S.focusPoint && S.focusPoint.length === 2) ? S.focusPoint : null;

    function num(v, d) { return (typeof v === "number" && !isNaN(v)) ? v : d; }
    function isDepth(l) { return /depth/i.test(l.name) || (l.source && /depth/i.test(l.source.name)); }
    function findCLB(l) {
        var fx = l.property("ADBE Effect Parade");
        for (var i = 1; i <= fx.numProperties; i++) if (fx.property(i).matchName === CLB) return fx.property(i);
        return null;
    }
    function layerByName(nm) { for (var j = 1; j <= comp.numLayers; j++) if (comp.layer(j).name === nm) return comp.layer(j); return null; }
    function q(s) { return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"'; }

    // ---- 블러 레이어 / 뎁스 레이어 ----
    var target = null, depth = null, i;
    for (i = 0; i < sel.length; i++) if (findCLB(sel[i])) { target = sel[i]; break; }
    for (i = 0; i < sel.length; i++) if (sel[i] !== target && isDepth(sel[i])) { depth = sel[i]; break; }
    if (!target) for (i = 0; i < sel.length; i++) if (sel[i] !== depth) { target = sel[i]; break; }
    if (!depth) for (i = 0; i < sel.length; i++) if (sel[i] !== target) { depth = sel[i]; break; }
    if (!target) { alert("블러를 걸 레이어를 찾지 못했습니다.", TITLE); return; }

    app.beginUndoGroup(TITLE);
    try {
        var fx = findCLB(target), isNew = !fx;
        if (isNew) fx = target.property("ADBE Effect Parade").addProperty(CLB);
        var mapProp = fx.property(P(10));
        if (depth) mapProp.setValue(depth.index);
        else if (mapProp.value > 0 && mapProp.value !== target.index) depth = comp.layer(mapProp.value);
        if (!depth) throw new Error("뎁스 레이어를 찾지 못했습니다. 뎁스 레이어도 함께 선택하세요.");

        // 블러 맵 연결 (항상)
        fx.property(P(11)).setValue(1);     // Channel: Luminance
        fx.property(P(12)).setValue(2);     // Placement: Stretch Map to Fit
        fx.property(P(14)).setValue(0);     // Invert Blur Map: Off (스튜디오 뎁스 = 흰색 가까움, 반전은 PNG에 이미 반영)
        // 스튜디오와 같은 렌즈 (값을 붙여넣었거나 CLB를 새로 건 경우)
        if (custom || isNew) {
            fx.property(P(1)).setValue(radius1920 * comp.width / 1920);
            fx.property(P(4)).setValue(num(S.irisRoundness, 100));   // 원형 조리개
            fx.property(P(17)).setValue(num(S.highlightGain, 0));    // 하이라이트 부스트 없음
            fx.property(P(21)).setValue(S.repeatEdge === false ? 0 : 1);
            fx.property(P(22)).setValue(S.linear ? 1 : 0);
        }

        // 뎁스 레이어: 숨김 (블러 맵·샘플링에는 그대로 쓰임), 컴프 크기에 맞춤
        depth.enabled = false;
        if (depth.source && depth.source.width && (depth.source.width !== comp.width || depth.source.height !== comp.height)) {
            var tg = depth.property("ADBE Transform Group");
            tg.property("ADBE Scale").setValue([comp.width / depth.source.width * 100, comp.height / depth.source.height * 100]);
            tg.property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
        }

        // FOCUS 널
        var name = "FOCUS", n = 2;
        while (layerByName(name)) name = "FOCUS " + (n++);
        var nul = comp.layers.addNull();
        nul.name = name; nul.label = 11;
        nul.comment = "Z-Depth Studio 초점: 널을 옮기면 그 위치의 뎁스로 초점. 컨트롤 설명은 스크립트 창·스튜디오 'FOCUS 널 컨트롤' 참고";
        nul.property("ADBE Transform Group").property("ADBE Position").setValue(
            pt ? [pt[0] * comp.width, pt[1] * comp.height] : [comp.width / 2, comp.height / 2]);
        var ctl = nul.property("ADBE Effect Parade");
        var cFollow = ctl.addProperty("ADBE Checkbox Control"); cFollow.name = "Follow Depth";
        cFollow.property(1).setValue(pt || !custom ? 1 : 0);
        var cStudio = ctl.addProperty("ADBE Slider Control"); cStudio.name = "Studio Focus";
        cStudio.property(1).setValue(focal);
        var cSize = ctl.addProperty("ADBE Slider Control"); cSize.name = "Sample Size (px)";
        cSize.property(1).setValue(Math.max(4, Math.round(comp.width / 480)));
        var cOff = ctl.addProperty("ADBE Slider Control"); cOff.name = "Focus Offset";
        var cRead = ctl.addProperty("ADBE Slider Control"); cRead.name = "Focus Readout";

        fx.property(P(13)).expression =
            "// Z-Depth Studio: FOCUS 널 위치의 뎁스 값 = Blur Focal Distance\n" +
            "var n = thisComp.layer(" + q(name) + ");\n" +
            "var v = n.effect(\"Studio Focus\")(1).value;\n" +
            "if (n.effect(\"Follow Depth\")(1).value) {\n" +
            "  var d = thisProperty.propertyGroup(1)(10); // Blur Map Layer\n" +
            "  var sz = Math.max(1, n.effect(\"Sample Size (px)\")(1).value);\n" +
            "  var p = d.fromComp(n.toComp(n.anchorPoint));\n" +
            "  var k = Math.max(1e-3, Math.abs(d.transform.scale.value[0]) / 100);\n" +
            "  var c = d.sampleImage(p, [sz / k / 2, sz / k / 2], true, time);\n" +
            "  v = (c[0] + c[1] + c[2]) / 3;\n" +
            "}\n" +
            "clamp(v + n.effect(\"Focus Offset\")(1).value / 100, 0, 1);";
        cRead.property(1).expression =
            "// 읽기 전용: 블러 레이어의 Blur Focal Distance\n" +
            "thisComp.layer(" + q(target.name) + ").effect(" + q(fx.name) + ")(13);";

        for (i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
        nul.selected = true;
    } catch (e) {
        alert("실패: " + e.message, TITLE);
    }
    app.endUndoGroup();
})();
