CREATE OR REPLACE FUNCTION public.upsert_customer_vehicle_quotation(p_quote jsonb, p_items jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_department text := case when upper(trim(coalesce(p_quote->>'department',''))) in ('LLM','LMM') then 'LLM' else nullif(trim(p_quote->>'department'), '') end;
  v_phone text := regexp_replace(coalesce(p_quote->>'phone',''), '[^0-9]', '', 'g');
  v_customer_name text := regexp_replace(trim(coalesce(p_quote->>'customer','')), '[[:space:]]+', ' ', 'g');
  v_model text := trim(coalesce(p_quote->>'model',''));
  v_variant text := trim(coalesce(p_quote->>'variant',''));
  v_quote_date date := coalesce(nullif(p_quote->>'date','')::date,CURRENT_DATE);
  v_assigned_user uuid;
  v_assigned_name text;
  v_viewer_role text;
  v_viewer_city text;
  v_row public.quotations%rowtype;
  v_existing_id uuid;
  v_new_quote_number text;
  v_item jsonb;
  v_line integer := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING errcode = '42501';
  END IF;
  IF NOT private.has_permission('quotation_management'::app_module, 'create'::app_action) THEN
    RAISE EXCEPTION 'No quotation create permission.' USING errcode = '42501';
  END IF;
  IF v_department IS NULL OR NOT private.can_access_department(v_department) THEN
    RAISE EXCEPTION 'You do not have access to this quotation department.' USING errcode = '42501';
  END IF;
  IF v_customer_name = '' THEN
    RAISE EXCEPTION 'Enter a customer name.';
  END IF;
  IF length(v_phone) <> 10 OR v_model = '' OR v_variant = '' THEN
    RAISE EXCEPTION 'Enter a valid 10-digit mobile number, vehicle model and variant.';
  END IF;

  v_assigned_user := coalesce(nullif(p_quote->>'salesConsultantId','')::uuid, v_user);
  SELECT lower(trim(coalesce(p.designation,''))), coalesce(p.city,'')
    INTO v_viewer_role, v_viewer_city
  FROM public.profiles p
  WHERE p.user_id = v_user AND p.status = 'active' AND p.deleted_at IS NULL;

  IF v_assigned_user <> v_user THEN
    IF NOT (
      v_viewer_role IN ('manager','general manager','admin','super admin')
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_user AND p.is_super_admin IS TRUE)
    ) THEN
      RAISE EXCEPTION 'Only Manager, General Manager, Admin and Super Admin can change the Sales Consultant.' USING errcode = '42501';
    END IF;

    SELECT p.full_name INTO v_assigned_name
    FROM public.profiles p
    WHERE p.user_id = v_assigned_user
      AND p.designation = 'Executive'
      AND p.status = 'active'
      AND p.deleted_at IS NULL
      AND (
        (case when upper(trim(coalesce(p.department,''))) in ('LLM','LMM') then 'lmm' else lower(trim(coalesce(p.department,''))) end)
          = (case when upper(trim(v_department)) in ('LLM','LMM') then 'lmm' else lower(trim(v_department)) end)
        OR EXISTS (
          SELECT 1 FROM unnest(coalesce(p.department_access,array[]::text[])) d
          WHERE (case when upper(trim(d)) in ('LLM','LMM') then 'lmm' else lower(trim(d)) end)
            = (case when upper(trim(v_department)) in ('LLM','LMM') then 'lmm' else lower(trim(v_department)) end)
        )
      )
      AND (v_viewer_role <> 'manager' OR private.can_access_city(p.city))
    LIMIT 1;

    IF v_assigned_name IS NULL THEN
      RAISE EXCEPTION 'Selected Sales Consultant is not an active Executive assigned to this department and accessible city.' USING errcode = '42501';
    END IF;
  ELSE
    SELECT coalesce(p.full_name, p.email) INTO v_assigned_name
    FROM public.profiles p
    WHERE p.user_id = v_user AND p.status = 'active' AND p.deleted_at IS NULL;
  END IF;

  -- Serialize concurrent saves for this exact customer/vehicle identity.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array(
      lower(regexp_replace(trim(v_department), '[[:space:]]+', ' ', 'g')),
      lower(regexp_replace(trim(v_customer_name), '[[:space:]]+', ' ', 'g')),
      v_phone,
      lower(regexp_replace(trim(v_model), '[[:space:]]+', ' ', 'g')),
      lower(regexp_replace(trim(v_variant), '[[:space:]]+', ' ', 'g'))
    )::text, 0
  ));

  -- Price, discount, accessories and totals are deliberately excluded from identity.
  SELECT q.id INTO v_existing_id
  FROM public.quotations q
  WHERE lower(regexp_replace(trim(coalesce(q.department,'')), '[[:space:]]+', ' ', 'g')) =
        lower(regexp_replace(trim(v_department), '[[:space:]]+', ' ', 'g'))
    AND lower(regexp_replace(trim(coalesce(q.customer_name,'')), '[[:space:]]+', ' ', 'g')) =
        lower(regexp_replace(trim(v_customer_name), '[[:space:]]+', ' ', 'g'))
    AND regexp_replace(coalesce(q.phone,''), '[^0-9]', '', 'g') = v_phone
    AND lower(regexp_replace(trim(coalesce(q.model,'')), '[[:space:]]+', ' ', 'g')) =
        lower(regexp_replace(trim(v_model), '[[:space:]]+', ' ', 'g'))
    AND lower(regexp_replace(trim(coalesce(q.variant,'')), '[[:space:]]+', ' ', 'g')) =
        lower(regexp_replace(trim(v_variant), '[[:space:]]+', ' ', 'g'))
  ORDER BY q.created_at DESC
  LIMIT 1
  FOR UPDATE;

  PERFORM pg_catalog.set_config('app.allow_duplicate_quotation', 'on', true);

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.quotations SET
      customer_name=v_customer_name, phone=v_phone,
      address=nullif(p_quote->>'address',''),
      customer_gstin=nullif(p_quote->>'customerGstin',''),
      sales_mobile=nullif(p_quote->>'salesMobile',''),
      vehicle_count=coalesce(nullif(p_quote->>'vehicleNos','')::integer,1),
      hypo=nullif(p_quote->>'hypo',''), model=v_model, variant=v_variant,
      colour=nullif(p_quote->>'colour',''), sales_person=v_assigned_name,
      contact_person=nullif(p_quote->>'contactPerson',''),
      contact_mobile=nullif(p_quote->>'contactMobile',''),
      email=nullif(p_quote->>'email',''), branch_address=nullif(p_quote->>'branchAddress',''),
      helpline=nullif(p_quote->>'helpline',''), pan=nullif(p_quote->>'pan',''),
      gstin=nullif(p_quote->>'gstin',''),
      subtotal=coalesce(nullif(p_quote->>'subtotal','')::numeric,0),
      discount=coalesce(nullif(p_quote->>'discount','')::numeric,0),
      total=greatest(0,coalesce(nullif(p_quote->>'subtotal','')::numeric,0)-coalesce(nullif(p_quote->>'discount','')::numeric,0)),
      amount_words=coalesce(p_quote->>'amountWords',''),
      terms=coalesce(p_quote->'terms','[]'::jsonb),
      bank_details=coalesce(p_quote->'bank','{}'::jsonb),
      status='Approved', approved_by=NULL, approved_at=NULL,
      updated_by=v_user, updated_at=now()
    WHERE id=v_existing_id
    RETURNING * INTO v_row;

    DELETE FROM public.quotation_items WHERE quotation_id=v_existing_id;
    v_line := 0;
    FOR v_item IN SELECT value FROM jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
    LOOP
      v_line := v_line + 1;
      INSERT INTO public.quotation_items(quotation_id,line_no,particulars,amount,is_discount,is_custom)
      VALUES (
        v_existing_id, v_line, coalesce(v_item->>'name','Other'),
        coalesce(nullif(v_item->>'amount','')::numeric,0),
        coalesce((v_item->>'discount')::boolean,false),
        coalesce((v_item->>'custom')::boolean,false)
      );
    END LOOP;

    RETURN jsonb_build_object('row',to_jsonb(v_row),'updated_existing',true);
  END IF;

  v_new_quote_number := private.next_monthly_quote_number(v_department,v_customer_name,v_quote_date);

  INSERT INTO public.quotations (
    quote_number, department, quote_date, customer_name, phone, address, customer_gstin, sales_mobile,
    vehicle_count, hypo, model, variant, colour, sales_person, contact_person, contact_mobile,
    email, branch_address, helpline, pan, gstin, subtotal, discount, total, amount_words,
    terms, bank_details, created_by, created_by_name, updated_by, status
  ) VALUES (
    v_new_quote_number, v_department, v_quote_date, v_customer_name, v_phone,
    nullif(p_quote->>'address',''), nullif(p_quote->>'customerGstin',''), nullif(p_quote->>'salesMobile',''),
    coalesce(nullif(p_quote->>'vehicleNos','')::integer,1), nullif(p_quote->>'hypo',''),
    v_model, v_variant, nullif(p_quote->>'colour',''), v_assigned_name,
    nullif(p_quote->>'contactPerson',''), nullif(p_quote->>'contactMobile',''),
    nullif(p_quote->>'email',''), nullif(p_quote->>'branchAddress',''), nullif(p_quote->>'helpline',''),
    nullif(p_quote->>'pan',''), nullif(p_quote->>'gstin',''),
    coalesce(nullif(p_quote->>'subtotal','')::numeric,0), coalesce(nullif(p_quote->>'discount','')::numeric,0),
    greatest(0,coalesce(nullif(p_quote->>'subtotal','')::numeric,0)-coalesce(nullif(p_quote->>'discount','')::numeric,0)),
    coalesce(p_quote->>'amountWords',''),
    coalesce(p_quote->'terms','[]'::jsonb), coalesce(p_quote->'bank','{}'::jsonb),
    v_assigned_user, v_assigned_name, v_user, 'Approved'
  )
  RETURNING * INTO v_row;

  FOR v_item IN SELECT value FROM jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
  LOOP
    v_line := v_line + 1;
    INSERT INTO public.quotation_items(quotation_id,line_no,particulars,amount,is_discount,is_custom)
    VALUES (
      v_row.id, v_line, coalesce(v_item->>'name','Other'),
      coalesce(nullif(v_item->>'amount','')::numeric,0),
      coalesce((v_item->>'discount')::boolean,false),
      coalesce((v_item->>'custom')::boolean,false)
    );
  END LOOP;

  RETURN jsonb_build_object('row',to_jsonb(v_row),'updated_existing',false);
END;
$function$
;