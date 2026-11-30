from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, require_roles
from app.database import get_db
from app.models.category import Category
from app.models.user import User, UserRole
from app.schemas.category import BulkDeleteCategoriesIn, CategoryCreate, CategoryOut, CategoryUpdate
from app.services import marketplace_service as mp

router = APIRouter(prefix="/categories", tags=["Categories"])

WRITE_ROLES = (UserRole.admin, UserRole.director, UserRole.warehouse)


@router.get("/", response_model=List[CategoryOut])
def list_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Faqat ota kategoriyalar, children ichiga kiritiladi
    q = db.query(Category).filter(Category.parent_id == None, Category.is_deleted == False)
    q = q.filter(Category.company_id == current_user.company_id)
    return q.order_by(Category.sort_order).all()


@router.get("/all", response_model=List[CategoryOut])
def list_all_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Category).filter(Category.is_deleted == False)
    q = q.filter(Category.company_id == current_user.company_id)
    return q.order_by(Category.sort_order).all()


@router.get("/{category_id}", response_model=CategoryOut)
def get_category(
    category_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Category).filter(Category.id == category_id, Category.is_deleted == False)
    q = q.filter(Category.company_id == current_user.company_id)
    cat = q.first()
    if not cat:
        raise HTTPException(status_code=404, detail="Kategoriya topilmadi")
    return cat


@router.post("/", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(
    data: CategoryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    if data.parent_id:
        parent = db.query(Category).filter(Category.id == data.parent_id).first()
        if not parent:
            raise HTTPException(status_code=404, detail="Ota kategoriya topilmadi")

    cat = Category(name=data.name, parent_id=data.parent_id, sort_order=data.sort_order, is_perishable=data.is_perishable, markup_pct=data.markup_pct, company_id=current_user.company_id)
    if data.image_url:
        from app.services.restaurant_menu import clean_image_url
        cat.image_url = clean_image_url(data.image_url)
    db.add(cat)
    db.commit()
    db.refresh(cat)
    return cat


@router.put("/{category_id}", response_model=CategoryOut)
def update_category(
    category_id: int,
    data: CategoryUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    q = db.query(Category).filter(Category.id == category_id, Category.is_deleted == False)
    q = q.filter(Category.company_id == current_user.company_id)
    cat = q.first()
    if not cat:
        raise HTTPException(status_code=404, detail="Kategoriya topilmadi")

    if data.name is not None:
        cat.name = data.name
    if data.parent_id is not None:
        cat.parent_id = data.parent_id
    if data.sort_order is not None:
        cat.sort_order = data.sort_order
    if data.is_perishable is not None:
        cat.is_perishable = data.is_perishable
    if "markup_pct" in data.model_fields_set:  # D1.3: null — ustamani tozalash
        cat.markup_pct = data.markup_pct
    if "image_url" in data.model_fields_set:   # restoran menyu bo'limi rasmi
        from app.services.restaurant_menu import clean_image_url
        cat.image_url = clean_image_url(data.image_url)

    db.commit()
    db.refresh(cat)
    return cat


@router.delete("/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(
    category_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    q = db.query(Category).filter(Category.id == category_id, Category.is_deleted == False)
    q = q.filter(Category.company_id == current_user.company_id)
    cat = q.first()
    if not cat:
        raise HTTPException(status_code=404, detail="Kategoriya topilmadi")

    # Soft delete: faqat is_deleted ni True qilamiz
    # Lekin agar mahsuloti bo'lsa o'chirmaslik mantiqli bo'lishi mumkin (yoki soft delete bo'lgani uchun ruxsat berish)
    # User filter qilishni so'raganiga ko'ra, soft delete qilamiz.
    
    cat.is_deleted = True
    db.commit()


@router.post("/bulk-delete")
def bulk_delete_categories(
    data: BulkDeleteCategoriesIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    query = db.query(Category).filter(
        Category.company_id == current_user.company_id,
        Category.is_deleted == False,
    )
    if not data.delete_all:
        if not data.category_ids:
            return {"message": "Hech qanday kategoriya tanlanmagan", "count": 0}
        query = query.filter(Category.id.in_(data.category_ids))

    count = query.update({"is_deleted": True}, synchronize_session=False)
    db.commit()
    return {"message": f"{count} ta kategoriya o'chirildi", "count": count}


@router.delete("/all-categories")
def delete_all_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    count = db.query(Category).filter(
        Category.company_id == current_user.company_id,
        Category.is_deleted == False,
    ).update({"is_deleted": True}, synchronize_session=False)
    db.commit()
    return {"message": f"Barcha {count} ta kategoriya o'chirildi", "count": count}

@router.post("/seed-clothing")
def seed_clothing_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.super_admin, UserRole.admin, UserRole.director)),
):
    """Kiyim-kechak uchun tayyor kategoriyalarni kiritadi."""
    clothing = [
        {"name": "Erkaklar kiyimi", "sub": ["Kostyum-shim", "Ko'ylaklar", "T-shirt (Futbolka)", "Jinsi va shimlar", "Kurtka va paltolar", "Poyabzal", "Aksessuarlar"]},
        {"name": "Ayollar kiyimi", "sub": ["Ko'ylak va yubkalar", "Bluzkalar", "T-shirt va toplar", "Jinsi va shimlar", "Kurtka va paltolar", "Poyabzal", "Aksessuarlar"]},
        {"name": "Bolalar kiyimi", "sub": ["O'g'il bolalar kiyimi", "Qiz bolalar kiyimi", "Chaqaloqlar kiyimi", "Maktab formasi", "Oyoq kiyimlar"]},
        {"name": "Sport kiyimlari", "sub": ["Sport kostyumlari", "Krossovkalar", "Sport anjomlari"]},
        {"name": "Uy kiyimlari", "sub": ["Pijamalar", "Uy shippaklari"]}
    ]
    
    count = 0
    for idx, main_cat in enumerate(clothing):
        # Ota kategoriyani qidirish yoki yaratish
        parent = db.query(Category).filter(Category.name == main_cat["name"], Category.company_id == current_user.company_id, Category.is_deleted == False).first()
        if not parent:
            parent = Category(name=main_cat["name"], sort_order=idx*10, company_id=current_user.company_id)
            db.add(parent)
            db.flush()
            count += 1
            
        # Quyi kategoriyalarni qidirish yoki yaratish
        for sub_idx, sub_name in enumerate(main_cat["sub"]):
            sub = db.query(Category).filter(Category.name == sub_name, Category.parent_id == parent.id, Category.company_id == current_user.company_id, Category.is_deleted == False).first()
            if not sub:
                sub = Category(name=sub_name, parent_id=parent.id, sort_order=sub_idx*10, company_id=current_user.company_id)
                db.add(sub)
                count += 1
                
    if count > 0:
        db.commit()
        return {"message": f"{count} ta kategoriya yaratildi"}
    return {"message": "Barcha kategoriyalar allaqachon mavjud"}


# Restoran menyusi uchun tayyor bo'limlar (tekis ro'yxat: kassada bo'lim kartochkalari)
RESTAURANT_SEED = (
    "Salatlar", "Birinchi taomlar", "Ikkinchi taomlar", "Milliy taomlar", "Gril", "Fast food", "Pitsa",
    "Garnirlar", "Souslar", "Non", "Desertlar", "Ichimliklar", "Issiq ichimliklar", "Kokteyllar",
)


@router.post("/seed-restaurant")
def seed_restaurant_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.super_admin, UserRole.admin, UserRole.director)),
):
    """Restoran uchun tayyor menyu bo'limlari. Bor bo'limlar (nomi bo'yicha) qayta yaratilmaydi."""
    have = {n.strip().lower() for (n,) in db.query(Category.name).filter(
        Category.company_id == current_user.company_id, Category.is_deleted == False)}  # noqa: E712
    top = db.query(Category.sort_order).filter(Category.company_id == current_user.company_id,
                                               Category.is_deleted == False).all()  # noqa: E712
    order = max([o for (o,) in top if o is not None] or [0])
    count = 0
    for name in RESTAURANT_SEED:
        if name.lower() in have:
            continue
        order += 1
        db.add(Category(name=name, sort_order=order, company_id=current_user.company_id))
        count += 1
    if count:
        db.commit()
        return {"message": f"{count} ta bo'lim yaratildi", "count": count}
    return {"message": "Barcha bo'limlar allaqachon mavjud", "count": 0}


@router.post("/sync-mirmaza")
def sync_mirmaza_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(UserRole.super_admin, UserRole.admin, UserRole.director)),
):
    """Mir-maza.uz dan jonli kategoriyalarni olib keladi va korxonaga qo'shadi."""
    cats = mp.fetch_categories(force=True)
    if not cats:
        raise HTTPException(
            status_code=502,
            detail="Mir-maza dan kategoriyalarni yuklab bo'lmadi. Manba API tekshirilmoqda.",
        )

    count_created = 0
    count_updated = 0
    mirmaza_id_to_cat = {}
    mirmaza_id_to_parent_mid = {}
    mirmaza_id_to_parent_name = {}

    # 1-bosqich: Barcha kategoriyalarni yaratish / yangilash
    for c in cats:
        mid = c.get("id")
        name = str(c.get("name") or "").strip()
        if not name:
            continue
        sort_order = c.get("sort_order", 0)
        pmid = c.get("parent_id")
        pname = c.get("parent_name")

        if pmid not in (None, "", 0):
            try:
                mirmaza_id_to_parent_mid[mid] = int(pmid)
            except (ValueError, TypeError):
                pass
        if pname:
            mirmaza_id_to_parent_name[mid] = str(pname).strip()

        existing = db.query(Category).filter(
            Category.name == name,
            Category.company_id == current_user.company_id,
        ).first()

        if existing:
            if existing.is_deleted:
                existing.is_deleted = False
                count_created += 1
            else:
                count_updated += 1
            existing.sort_order = sort_order
            cat_obj = existing
        else:
            cat_obj = Category(
                name=name,
                sort_order=sort_order,
                company_id=current_user.company_id,
            )
            db.add(cat_obj)
            count_created += 1

        if mid is not None:
            mirmaza_id_to_cat[mid] = cat_obj

    db.flush()

    # 2-bosqich: Ota-bola (parent_id) bog'lanishlarini to'g'ri o'rnatish
    count_linked = 0
    for mid, cat_obj in mirmaza_id_to_cat.items():
        parent_cat = None
        # 1. Mir-maza parent_id bo'yicha bog'lash
        parent_mid = mirmaza_id_to_parent_mid.get(mid)
        if parent_mid and parent_mid in mirmaza_id_to_cat:
            parent_cat = mirmaza_id_to_cat[parent_mid]
        
        # 2. Agar parent_mid topilmasa, ota kategoriya nomi bo'yicha bog'lash
        if not parent_cat and mid in mirmaza_id_to_parent_name:
            pname = mirmaza_id_to_parent_name[mid]
            parent_cat = db.query(Category).filter(
                Category.name == pname,
                Category.company_id == current_user.company_id,
                Category.is_deleted == False,
            ).first()

        if parent_cat and parent_cat.id != cat_obj.id:
            cat_obj.parent_id = parent_cat.id
            count_linked += 1

    db.commit()
    return {
        "message": f"Mir-maza kategoriyalari yuklandi: {count_created} ta yangi/tiklandi, {count_updated} ta yangilandi, {count_linked} ta ota-bola bog'landi.",
        "created_count": count_created,
        "updated_count": count_updated,
        "linked_count": count_linked,
        "total": len(cats),
    }

