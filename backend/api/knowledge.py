"""知识提取 + 管理 API"""

import json
import os
import uuid
import traceback
from datetime import datetime

from fastapi import APIRouter, Depends, UploadFile, File

from backend.db import get_db

router = APIRouter(tags=["knowledge"])

IMAGE_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "note_images")
os.makedirs(IMAGE_DIR, exist_ok=True)


# ═══════════════════════════════════════════
#  OCR
# ═══════════════════════════════════════════

_ocr_reader = None


def _try_import_easyocr() -> str:
    """尝试 import easyocr，返回 None 表示成功，否则返回错误信息。"""
    try:
        import easyocr
        return None
    except Exception as e:
        return f"{type(e).__name__}: {e}"


def _get_ocr_reader():
    global _ocr_reader
    if _ocr_reader is not None:
        return _ocr_reader
    err = _try_import_easyocr()
    if err:
        raise RuntimeError(f"easyocr 不可用: {err}")
    import easyocr
    print("[OCR] 初始化 EasyOCR reader (ch_sim+en)...")
    _ocr_reader = easyocr.Reader(['ch_sim', 'en'], gpu=False, verbose=False)
    print("[OCR] EasyOCR reader 就绪")
    return _ocr_reader


def _ocr_image(abs_path: str) -> str:
    """OCR 单张图片，返回文字。"""
    if not os.path.exists(abs_path):
        return ""
    try:
        reader = _get_ocr_reader()
        results = reader.readtext(abs_path, detail=0)
        return '\n'.join(results) if results else ''
    except RuntimeError:
        raise
    except Exception as e:
        print(f"[OCR] 识别异常: {type(e).__name__}: {e}")
        traceback.print_exc()
        return ""


# ═══════════════════════════════════════════
#  图片上传
# ═══════════════════════════════════════════

@router.post("/notes/upload-image")
async def upload_note_image(file: UploadFile = File(...)):
    ext = os.path.splitext(file.filename or "image.png")[1] or ".png"
    safe_name = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}{ext}"
    save_path = os.path.join(IMAGE_DIR, safe_name)
    content = await file.read()
    with open(save_path, "wb") as f:
        f.write(content)
    relative_path = f"data/note_images/{safe_name}"
    return {"ok": True, "path": relative_path, "filename": safe_name}


# ═══════════════════════════════════════════
#  笔记分析
# ═══════════════════════════════════════════

@router.post("/notes/{note_id}/analyze")
def analyze_note(note_id: int, db=Depends(get_db)):
    from utils.llm import analyze_note as ai_analyze_note, generate_knowledge_profile

    notes = db.get_all_notes()
    note = next((n for n in notes if n["id"] == note_id), None)
    if not note:
        return {"error": "笔记不存在"}

    status = db.get_note_analysis_status(note_id)
    if status == "analyzing":
        return {"error": "该笔记正在分析中，请稍候"}

    db.update_note_analysis_status(note_id, "analyzing")

    try:
        existing_summary = db.get_knowledge_context_for_chat()

        # 解析图片
        image_paths_str = note.get("image_paths", "[]")
        try:
            image_paths = json.loads(image_paths_str) if image_paths_str else []
        except (json.JSONDecodeError, TypeError):
            image_paths = []

        # 拼接笔记内容：正文 + OCR 图片文字
        note_content = (note.get("content") or "").strip()
        ocr_status = "ok"
        ocr_text = ""
        ocr_err = _try_import_easyocr()

        if image_paths:
            ocr_parts = []
            # 1) 先试 easyocr
            easyocr_worked = False
            if ocr_err is None:
                for p in image_paths:
                    if not p:
                        continue
                    if not os.path.isabs(p):
                        abs_path = os.path.normpath(os.path.join(
                            os.path.dirname(__file__), "..", "..", p.replace("\\", "/")
                        ))
                    else:
                        abs_path = p
                    text = _ocr_image(abs_path)
                    if text.strip():
                        ocr_parts.append(f"【图片：{os.path.basename(p)}】\n{text}")
                        easyocr_worked = True

            # 2) easyocr 没出结果 → 用 LLM 视觉模型
            if not ocr_parts:
                reason = ocr_err or "easyocr 初始化失败（模型未下载？）"
                print(f"[OCR] easyocr 无输出({reason})，改用 LLM 视觉模型...")
                from utils.llm import ocr_image_with_llm
                for p in image_paths:
                    if not p:
                        continue
                    if not os.path.isabs(p):
                        abs_path = os.path.normpath(os.path.join(
                            os.path.dirname(__file__), "..", "..", p.replace("\\", "/")
                        ))
                    else:
                        abs_path = p
                    text = ocr_image_with_llm(abs_path)
                    if text.strip():
                        ocr_parts.append(f"【图片：{os.path.basename(p)}】\n{text}")
                ocr_status = "llm_ocr" if ocr_parts else "empty"

            if ocr_parts:
                ocr_text = '\n\n---\n\n'.join(ocr_parts)
                prefix = "【以下为图片 OCR 提取的文字】\n\n" if note_content else "【图片 OCR 提取】\n\n"
                note_content = f"{note_content}\n\n{prefix}{ocr_text}" if note_content else f"{prefix}{ocr_text}"

        result = ai_analyze_note(
            note_content=note_content,
            note_title=note.get("title", ""),
            image_count=len(image_paths),
            existing_knowledge_summary=existing_summary,
        )

        saved_ids = []
        for item in result.get("knowledge_items", []):
            if item.get("confidence", 0) >= 0.6:
                kid = db.upsert_extracted_knowledge({
                    "module": item.get("module", "其他"),
                    "question_type": item.get("question_type", ""),
                    "title": item.get("title", "未命名"),
                    "content": item.get("content", ""),
                    "source_note_id": note_id,
                    "quality_score": result.get("quality_score", 0.0),
                    "confidence": item.get("confidence", 0.5),
                })
                saved_ids.append(kid)

        db.update_note_analysis_status(note_id, "completed", json.dumps({
            "quality_score": result.get("quality_score"),
            "saved_count": len(saved_ids),
        }, ensure_ascii=False))

        generate_knowledge_profile(db, force=True)

        return {
            "ok": True,
            "note_id": note_id,
            "quality_score": result.get("quality_score"),
            "quality_reason": result.get("quality_reason"),
            "knowledge_items": result.get("knowledge_items", []),
            "redundancy_note": result.get("redundancy_note", ""),
            "summary": result.get("summary", ""),
            "saved_count": len(saved_ids),
            "saved_ids": saved_ids,
            "image_count": len(image_paths),
            "ocr_status": ocr_status,
            "ocr_text": ocr_text[:500] if ocr_text else "",
        }

    except Exception as e:
        traceback.print_exc()
        db.update_note_analysis_status(note_id, "failed", json.dumps({"error": str(e)}))
        return {"error": f"分析失败：{str(e)}"}


# ═══════════════════════════════════════════
#  知识管理
# ═══════════════════════════════════════════

@router.get("/knowledge")
def list_knowledge(module: str = None, db=Depends(get_db)):
    if module:
        return db.get_knowledge_by_module(module)
    return db.get_all_extracted_knowledge()


# 注意：此路由必须在 /knowledge/{knowledge_id} 之前声明
@router.get("/knowledge/profile")
def get_knowledge_profile():
    profile_path = os.path.join(
        os.path.dirname(__file__), "..", "..", "data", "knowledge_profile.md"
    )
    if os.path.exists(profile_path):
        with open(profile_path, "r", encoding="utf-8") as f:
            content = f.read()
    else:
        content = "暂无知识画像。请先分析笔记提取知识。"
    return {"content": content}


@router.post("/knowledge/profile/regenerate")
def regenerate_knowledge_profile(db=Depends(get_db)):
    from utils.llm import generate_knowledge_profile
    try:
        profile = generate_knowledge_profile(db, force=True)
        return {"ok": True, "content": profile}
    except Exception as e:
        return {"error": str(e)}


@router.delete("/knowledge/{knowledge_id}")
def delete_knowledge(knowledge_id: int, db=Depends(get_db)):
    db.delete_extracted_knowledge(knowledge_id)
    return {"ok": True}


@router.get("/notes/{note_id}/analysis-status")
def get_note_analysis_status(note_id: int, db=Depends(get_db)):
    notes = db.get_all_notes()
    note = next((n for n in notes if n["id"] == note_id), None)
    if not note:
        return {"error": "笔记不存在"}
    return {"note_id": note_id, "status": note.get("analysis_status", "pending")}
